'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedDbUser as getActiveAuthenticatedDbUser } from '@/lib/auth/serverUser';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { listActiveRoles, resolveRoleBySlugOrId } from '@/lib/roles';
import {
  computeAndSaveReadiness,
  projectImpact,
  type FullReadinessAssessment,
} from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';
import { getLearningPathForUser, type LearningPathResult } from '@/lib/learning';
import { listActiveSkillCatalogRows } from '@/lib/skills/catalog';
import { listFormattedUserSkills } from '@/lib/skills/userSkills';
import { generateRoadmapForUser } from '@/lib/roadmap';
import { inngest } from '@/lib/inngest/client';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { runInBackground } from '@/lib/async/background';
import { redactErrorForLog } from '@/lib/security/redact';

const selectRoleSchema = z.object({
  role: z.string().trim().min(1),
});

async function getAuthenticatedDbUser(): Promise<{
  id: string;
  targetRoleId: string | null;
}> {
  const dbUser = await getActiveAuthenticatedDbUser({ syncIfMissing: true });
  return {
    id: dbUser.id,
    targetRoleId: dbUser.targetRoleId,
  };
}

export async function getAvailableRoles() {
  return listActiveRoles();
}

export async function selectTargetRoleAction(input: unknown) {
  const parsed = selectRoleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Role identifier is required.' };
  }

  const [dbUser, role] = await Promise.all([
    getAuthenticatedDbUser(),
    resolveRoleBySlugOrId(parsed.data.role),
  ]);
  const userId = dbUser.id;

  if (!role) {
    return { success: false as const, error: 'Role not found.' };
  }

  const existingTargetRoadmap = await prisma.userRoadmap.findUnique({
    where: { userId_roleId: { userId, roleId: role.id } },
    select: {
      id: true,
      status: true,
      projects: { select: { id: true }, take: 1 },
    },
  });

  if (dbUser.targetRoleId === role.id) {
    const assessment = await computeAndSaveReadiness(userId, role.id);
    return {
      success: true as const,
      unchanged: true as const,
      cached: Boolean(
        existingTargetRoadmap?.status === 'READY' &&
          (existingTargetRoadmap.projects?.length ?? 0) > 0,
      ),
      roadmapStatus: existingTargetRoadmap?.status ?? null,
      beforeReadiness: assessment.readiness.total,
      afterReadiness: assessment.readiness.total,
      assessment,
    };
  }

  const rateLimits = await getConfig('rateLimits');
  const [burstLimit, dailyLimit] = await Promise.all([
    checkDbRateLimit({
      key: `role-change:${userId}`,
      limit: rateLimits.roleChangeMax,
      windowMs: rateLimits.roleChangeWindowMs,
    }),
    checkDbRateLimit({
      key: `role-change-daily:${userId}`,
      limit: rateLimits.roleChangeDailyMax,
      windowMs: rateLimits.roleChangeDailyWindowMs,
    }),
  ]);

  if (!burstLimit.allowed) {
    return {
      success: false as const,
      error: 'Too many role changes in a short period. Please wait a few minutes and try again.',
    };
  }

  if (!dailyLimit.allowed) {
    return {
      success: false as const,
      error: 'Daily dream role change limit reached. Please try again tomorrow.',
    };
  }

  let beforeReadiness: number | null = null;
  if (dbUser.targetRoleId) {
    const prevAssessment = await computeAndSaveReadiness(userId, dbUser.targetRoleId, {
      skipSnapshotSave: true,
    }).catch(() => null);
    beforeReadiness = prevAssessment?.readiness.total ?? null;
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      targetRoleId: role.id,
      dreamRole: role.name,
    },
  });

  const hasCachedReadyRoadmap = Boolean(
    existingTargetRoadmap?.status === 'READY' &&
      (existingTargetRoadmap.projects?.length ?? 0) > 0,
  );

  if (hasCachedReadyRoadmap) {
    const assessment = await computeAndSaveReadiness(userId, role.id);
    invalidateUserSummaryCache(userId);
    return {
      success: true as const,
      cached: true as const,
      roadmapStatus: 'READY' as const,
      beforeReadiness,
      afterReadiness: assessment.readiness.total,
      assessment,
    };
  }

  await prisma.userRoadmap.upsert({
    where: { userId_roleId: { userId, roleId: role.id } },
    update: { status: 'GENERATING', error: null },
    create: { userId, roleId: role.id, status: 'GENERATING', error: null },
  });

  const assessment = await computeAndSaveReadiness(userId, role.id);
  invalidateUserSummaryCache(userId);

  let dispatched = false;
  if (process.env.INNGEST_EVENT_KEY?.trim()) {
    try {
      await inngest.send({
        name: 'roadmap/generate.requested',
        data: { userId, roleId: role.id },
      });
      dispatched = true;
    } catch {
      // fallback to background task below
    }
  }

  if (!dispatched) {
    runInBackground(async () => {
      try {
        await generateRoadmapForUser(userId, role.id);
      } catch (err) {
        await prisma.userRoadmap
          .update({
            where: { userId_roleId: { userId, roleId: role.id } },
            data: {
              status: 'FAILED',
              error:
                err instanceof Error && err.message
                  ? err.message
                  : 'Roadmap generation failed. Please retry from Roadmaps.',
            },
          })
          .catch(() => {});
      }
    });
  }

  return {
    success: true as const,
    cached: false as const,
    roadmapStatus: 'GENERATING' as const,
    beforeReadiness,
    afterReadiness: assessment.readiness.total,
    assessment,
  };
}

export async function getMyReadinessAction() {
  const dbUser = await getAuthenticatedDbUser();
  return computeAndSaveReadiness(dbUser.id);
}

const templateIdSchema = z.string().trim().min(1).max(128);

export async function getTemplateImpactAction(templateId: string) {
  const parsedId = templateIdSchema.parse(templateId);
  const dbUser = await getAuthenticatedDbUser();
  return projectImpact(parsedId, dbUser.id);
}

/**
 * Single-round-trip bootstrap for /dashboard/career: computes readiness ONCE and
 * passes it straight into learning path + parallel catalog/skills/roadmap loads,
 * eliminating redundant loadReadinessContext passes and multi-action waterfalls.
 */
export interface CareerBootstrapSectionErrors {
  assessment?: string;
  learningPath?: string;
  roles?: string;
  roadmap?: string;
  catalogSkills?: string;
  userSkills?: string;
}

/**
 * Single-round-trip bootstrap for /dashboard/career: computes readiness ONCE and
 * passes it straight into learning path + catalog/skills/roadmap loads,
 * isolating individual section failures so one broken widget never crashes the page.
 */
export async function getCareerBootstrapAction() {
  const dbUser = await getActiveAuthenticatedDbUser({ syncIfMissing: true });
  const sectionErrors: CareerBootstrapSectionErrors = {};

  let assessment: FullReadinessAssessment | null = null;
  let noValidDreamRole = false;
  try {
    assessment = await computeAndSaveReadiness(dbUser.id);
  } catch (err) {
    if (isNoValidDreamRoleError(err)) {
      noValidDreamRole = true;
    } else {
      console.error('Failed to compute readiness in getCareerBootstrapAction:', redactErrorForLog(err));
      sectionErrors.assessment = 'Unable to calculate readiness right now.';
    }
  }

  const [
    learningPathResult,
    rolesResult,
    roadmapResult,
    catalogSkillsResult,
    userSkillsResult,
  ] = await Promise.allSettled([
    assessment
      ? getLearningPathForUser(dbUser.id, assessment)
      : noValidDreamRole
        ? Promise.resolve(null)
        : Promise.reject(new Error('Readiness assessment unavailable')),
    listActiveRoles(),
    dbUser.targetRoleId
      ? prisma.userRoadmap.findUnique({
          where: {
            userId_roleId: {
              userId: dbUser.id,
              roleId: dbUser.targetRoleId,
            },
          },
          select: { id: true, status: true },
        })
      : Promise.resolve(null),
    listActiveSkillCatalogRows(),
    listFormattedUserSkills(dbUser.id),
  ]);

  let learningPath: LearningPathResult | null = null;
  if (learningPathResult.status === 'fulfilled') {
    learningPath = learningPathResult.value;
  } else {
    if (assessment) {
      console.error(
        'Failed to load learning path in getCareerBootstrapAction:',
        redactErrorForLog(learningPathResult.reason),
      );
    }
    sectionErrors.learningPath = 'Unable to load learning path right now.';
  }

  const roles =
    rolesResult.status === 'fulfilled'
      ? rolesResult.value
      : (() => {
          console.error(
            'Failed to load roles in getCareerBootstrapAction:',
            redactErrorForLog(rolesResult.reason),
          );
          sectionErrors.roles = 'Unable to load career roles right now.';
          return [];
        })();

  const roadmapRow =
    roadmapResult.status === 'fulfilled'
      ? roadmapResult.value
      : (() => {
          console.error(
            'Failed to load roadmap status in getCareerBootstrapAction:',
            redactErrorForLog(roadmapResult.reason),
          );
          sectionErrors.roadmap = 'Unable to load roadmap status.';
          return null;
        })();

  const catalogRows =
    catalogSkillsResult.status === 'fulfilled'
      ? catalogSkillsResult.value
      : (() => {
          console.error(
            'Failed to load skill catalog in getCareerBootstrapAction:',
            redactErrorForLog(catalogSkillsResult.reason),
          );
          sectionErrors.catalogSkills = 'Unable to load skill catalog.';
          return [];
        })();

  const userSkills =
    userSkillsResult.status === 'fulfilled'
      ? userSkillsResult.value
      : (() => {
          console.error(
            'Failed to load user skills in getCareerBootstrapAction:',
            redactErrorForLog(userSkillsResult.reason),
          );
          sectionErrors.userSkills = 'Unable to load your skills right now.';
          return [];
        })();

  return {
    assessment,
    learningPath,
    roles,
    roadmap: roadmapRow ? { status: roadmapRow.status } : null,
    catalogSkills: catalogRows.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      category: s.category ?? 'Core',
    })),
    userSkills,
    sectionErrors,
    noValidDreamRole,
  };
}
