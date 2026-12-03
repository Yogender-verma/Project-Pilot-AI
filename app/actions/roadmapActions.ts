'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedDbUser } from '@/lib/auth/serverUser';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { inngest } from '@/lib/inngest/client';
import {
  generateRoadmapForUser,
  listUserRoadmapSummaries,
  updateManualMilestone,
} from '@/lib/roadmap';
import { getConfig, getAllConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { formatRateLimitMessage } from '@/lib/rateLimitUtils';
import { computeProjectImpactsBatch, getUserStreak } from '@/lib/readiness';
import { pollUserLinkedRepoCommits } from '@/lib/github';
import { findOutOfOrderMilestoneHint } from '@/lib/github/commitMatch';
import { parseStoredEvidence } from '@/lib/skills/rebuild';
import { runInBackground } from '@/lib/async/background';
import type {
  ProjectMissingSkillItem,
  ProjectMissingSkillsActionResult,
  ProjectSkillResourceItem,
  ProjectTheoryActionResult,
  ProjectTheoryData,
  ProjectYoutubeLinkItem,
  UserProjectDetailsResult,
} from '@/lib/projects/types';

const startProjectSchema = z.object({
  userProjectId: z.string().min(1),
});

const getProjectDetailsSchema = z.union([
  z.string().min(1),
  z.object({ userProjectId: z.string().min(1) }),
]);

const setMilestoneSchema = z.object({
  userMilestoneId: z.string().min(1),
  completed: z.boolean(),
});

export async function getRoadmap() {
  const dbUser = await getAuthenticatedDbUser();

  const [roadmap, allSummaries] = await Promise.all([
    dbUser.targetRoleId
      ? prisma.userRoadmap.findUnique({
          where: {
            userId_roleId: {
              userId: dbUser.id,
              roleId: dbUser.targetRoleId,
            },
          },
          include: {
            role: { select: { id: true, slug: true, name: true } },
            projects: {
              where: { userId: dbUser.id },
              orderBy: { rank: 'asc' },
              include: {
                template: {
                  select: {
                    id: true,
                    level: true,
                    orderIndex: true,
                    title: true,
                    summary: true,
                    guide: true,
                    estimatedHours: true,
                    readinessImpact: true,
                  },
                },
                milestones: {
                  include: {
                    milestoneTemplate: {
                      select: {
                        id: true,
                        orderIndex: true,
                        title: true,
                        description: true,
                      },
                    },
                  },
                  orderBy: {
                    milestoneTemplate: { orderIndex: 'asc' },
                  },
                },
              },
            },
          },
        })
      : Promise.resolve(null),
    listUserRoadmapSummaries(dbUser.id, dbUser.targetRoleId).catch(() => []),
  ]);

  const archivedRoadmaps = allSummaries.filter((s) => !s.isCurrent);

  if (roadmap && roadmap.projects.length > 0) {
    const templateIds = roadmap.projects.map((p) => p.template.id);
    const impacts = await computeProjectImpactsBatch(templateIds, dbUser.id).catch(() => null);
    if (impacts && Object.keys(impacts).length > 0) {
      return {
        success: true as const,
        archivedRoadmaps,
        roadmap: {
          ...roadmap,
          projects: roadmap.projects.map((p) => ({
            ...p,
            projectedImpact: impacts[p.template.id] ?? p.template.readinessImpact,
          })),
        },
      };
    }
  }

  return { success: true as const, roadmap, archivedRoadmaps };
}

export async function triggerRoadmapGeneration(roleId?: string) {
  const dbUser = await getAuthenticatedDbUser();
  const targetRoleId = roleId || dbUser.targetRoleId || undefined;

  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `roadmap-gen:${dbUser.id}`,
    limit: rateLimits.roadmapGenerateMax,
    windowMs: rateLimits.roadmapGenerateWindowMs,
  });
  if (!rate.allowed) {
    const { retryAfterSeconds, message } = formatRateLimitMessage(
      'roadmap generation requests',
      rate.resetAt,
    );
    return {
      skipped: false as const,
      queued: false as const,
      rateLimited: true as const,
      retryAfterSeconds,
      error: message,
    };
  }

  if (targetRoleId) {
    await prisma.userRoadmap.upsert({
      where: { userId_roleId: { userId: dbUser.id, roleId: targetRoleId } },
      update: { status: 'PENDING', error: null },
      create: { userId: dbUser.id, roleId: targetRoleId, status: 'PENDING', error: null },
    });
  }

  let dispatched = false;
  if (process.env.INNGEST_EVENT_KEY?.trim()) {
    try {
      await inngest.send({
        name: 'roadmap/generate.requested',
        data: { userId: dbUser.id, roleId: targetRoleId },
      });
      dispatched = true;
    } catch (err) {
      console.error('Failed to enqueue roadmap generation:', err instanceof Error ? err.name : 'UnknownError');
    }
  }

  if (!dispatched) {
    const res = await generateRoadmapForUser(dbUser.id, targetRoleId);
    invalidateUserSummaryCache(dbUser.id);
    return res;
  }

  invalidateUserSummaryCache(dbUser.id);
  return { skipped: false as const, queued: true as const };
}

export async function startProject(input: unknown) {
  const parsed = startProjectSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid userProjectId' };
  }

  const dbUser = await getAuthenticatedDbUser();
  const owned = await prisma.userProject.findFirst({
    where: { id: parsed.data.userProjectId, userId: dbUser.id },
    select: { id: true, status: true, startedAt: true },
  });

  if (!owned) {
    return { success: false as const, error: 'Project not found or unauthorized.' };
  }

  const updated = await prisma.userProject.update({
    where: { id: owned.id },
    data: {
      status: owned.status === 'NOT_STARTED' ? 'IN_PROGRESS' : owned.status,
      startedAt: owned.startedAt ?? new Date(),
    },
  });

  invalidateUserSummaryCache(dbUser.id);
  return { success: true as const, project: updated };
}

export async function setMilestone(input: unknown) {
  const parsed = setMilestoneSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid milestone payload.' };
  }

  const dbUser = await getAuthenticatedDbUser();
  const result = await updateManualMilestone({
    userId: dbUser.id,
    userMilestoneId: parsed.data.userMilestoneId,
    completed: parsed.data.completed,
  });

  invalidateUserSummaryCache(dbUser.id);
  return { success: true as const, ...result };
}

/**
 * Returns full details for a single owned UserProject: milestones with evidence,
 * template guide, required skills, and project-scoped YoutubeLinks.
 */
export async function getUserProjectDetailsAction(
  input: unknown,
): Promise<UserProjectDetailsResult> {
  const dbUser = await getAuthenticatedDbUser();

  const parsed = getProjectDetailsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid userProjectId' };
  }

  const userProjectId =
    typeof parsed.data === 'string' ? parsed.data : parsed.data.userProjectId;

  const learningConfig = await getConfig('learningPath');
  const maxProjectVideos = Math.max(1, Math.min(1, learningConfig.videosPerProject));

  const owned = await prisma.userProject.findFirst({
    where: { id: userProjectId, userId: dbUser.id },
    include: {
      roadmap: {
        select: {
          id: true,
          roleId: true,
          role: { select: { slug: true, name: true } },
        },
      },
      template: {
        select: {
          id: true,
          level: true,
          orderIndex: true,
          title: true,
          summary: true,
          guide: true,
          estimatedHours: true,
          readinessImpact: true,
          skills: {
            select: {
              skill: { select: { id: true, slug: true, name: true, category: true } },
            },
          },
          links: {
            where: { kind: 'PROJECT' },
            orderBy: { qualityScore: 'desc' },
            take: maxProjectVideos,
            select: {
              id: true,
              url: true,
              title: true,
              channel: true,
              qualityScore: true,
            },
          },
        },
      },
      milestones: {
        orderBy: { milestoneTemplate: { orderIndex: 'asc' } },
        include: {
          milestoneTemplate: {
            select: {
              id: true,
              orderIndex: true,
              title: true,
              commitMessage: true,
              description: true,
              expectedOutcome: true,
            },
          },
        },
      },
    },
  });

  if (!owned) {
    return { success: false, error: 'Project not found or unauthorized.' };
  }

  const effectiveMilestones = owned.milestones;
  if (owned.repoFullName) {
    runInBackground(() => pollUserLinkedRepoCommits(dbUser.id, { projectId: owned.id }));
  }

  const [ghAccount, cachedRepos, latestSnapshot, streakInfo] = await Promise.all([
    prisma.connectedAccount.findUnique({
      where: { userId_provider: { userId: dbUser.id, provider: 'GITHUB' } },
      select: { id: true, username: true },
    }),
    prisma.githubRepoCache.findMany({
      where: { userId: dbUser.id },
      orderBy: { fetchedAt: 'desc' },
      select: { repoFullName: true },
    }),
    prisma.readinessSnapshot.findFirst({
      where: { userId: dbUser.id },
      orderBy: { createdAt: 'desc' },
      select: { total: true },
    }),
    getUserStreak(dbUser.id, dbUser.timezone || 'UTC').catch(() => ({
      currentStreak: 0,
    })),
  ]);

  const mappedMilestones = effectiveMilestones.map((m) => ({
    id: m.id,
    milestoneTemplateId: m.milestoneTemplateId,
    orderIndex: m.milestoneTemplate.orderIndex,
    title: m.milestoneTemplate.title,
    commitMessage: m.milestoneTemplate.commitMessage,
    description: m.milestoneTemplate.description,
    expectedOutcome: m.milestoneTemplate.expectedOutcome,
    status: m.status,
    source: m.source,
    confidence: m.confidence,
    suggested: m.suggested,
    evidence: m.evidence,
    completedAt: m.completedAt ? m.completedAt.toISOString() : null,
  }));

  const outOfOrderHint = findOutOfOrderMilestoneHint(
    mappedMilestones.map((m) => ({
      orderIndex: m.orderIndex,
      title: m.title,
      status: m.status,
    })),
  );

  return {
    success: true,
    project: {
      id: owned.id,
      status: owned.status,
      progressPct: owned.progressPct,
      rank: owned.rank,
      whyForYou: owned.whyForYou,
      repoFullName: owned.repoFullName,
      hasGithub: Boolean(ghAccount),
      githubUsername: ghAccount?.username ?? null,
      connectedRepos: cachedRepos.map((r) => r.repoFullName),
      readinessTotal: latestSnapshot?.total ?? 0,
      currentStreak: streakInfo.currentStreak,
      startedAt: owned.startedAt ? owned.startedAt.toISOString() : null,
      completedAt: owned.completedAt ? owned.completedAt.toISOString() : null,
      role: owned.roadmap?.role ?? null,
      outOfOrderHint,
      template: {
        id: owned.template.id,
        level: owned.template.level,
        orderIndex: owned.template.orderIndex,
        title: owned.template.title,
        summary: owned.template.summary,
        guide: owned.template.guide,
        estimatedHours: owned.template.estimatedHours,
        readinessImpact: owned.template.readinessImpact,
        skills: owned.template.skills.map((s) => s.skill),
      },
      youtubeLinks: owned.template.links,
      milestones: mappedMilestones,
    },
  };
}

/**
 * Lazy loader for Project Theory (plan, techStack, architecture, steps 1..5).
 * Only called when the user opens the Resources tab.
 */
export async function getProjectTheoryAction(
  input: unknown,
): Promise<ProjectTheoryActionResult> {
  const dbUser = await getAuthenticatedDbUser();
  const parsed = getProjectDetailsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid userProjectId' };
  }

  const userProjectId =
    typeof parsed.data === 'string' ? parsed.data : parsed.data.userProjectId;

  const owned = await prisma.userProject.findFirst({
    where: { id: userProjectId, userId: dbUser.id },
    select: {
      id: true,
      whyForYou: true,
      template: {
        select: {
          guide: true,
          theory: true,
        },
      },
    },
  });

  if (!owned) {
    return { success: false, error: 'Project not found or unauthorized.' };
  }

  return {
    success: true,
    guide: owned.template.guide,
    whyForYou: owned.whyForYou,
    theory: (owned.template.theory as ProjectTheoryData | null) ?? null,
  };
}

/**
 * Lazy loader for Missing Skills tab: computes project skills the student lacks
 * or is below weakBelow confidence threshold, with batched YouTube videos and
 * curated https:// resources for only those lacking skills.
 */
export async function getProjectMissingSkillsAction(
  input: unknown,
): Promise<ProjectMissingSkillsActionResult> {
  const dbUser = await getAuthenticatedDbUser();
  const parsed = getProjectDetailsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid userProjectId' };
  }

  const userProjectId =
    typeof parsed.data === 'string' ? parsed.data : parsed.data.userProjectId;

  const [config, owned, userSkills] = await Promise.all([
    getAllConfig(),
    prisma.userProject.findFirst({
      where: { id: userProjectId, userId: dbUser.id },
      select: {
        id: true,
        template: {
          select: {
            skills: {
              select: {
                skill: {
                  select: {
                    id: true,
                    slug: true,
                    name: true,
                    category: true,
                    resources: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.userSkill.findMany({
      where: { userId: dbUser.id },
      select: {
        skillId: true,
        confidence: true,
        evidence: true,
      },
    }),
  ]);

  if (!owned) {
    return { success: false, error: 'Project not found or unauthorized.' };
  }

  const threshold = config.extractionThresholds.weakBelow;
  const userSkillMap = new Map<string, { confidence: number; dismissed: boolean }>();
  for (const us of userSkills) {
    const meta = parseStoredEvidence(us.evidence);
    userSkillMap.set(us.skillId, {
      confidence: us.confidence,
      dismissed: Boolean(meta.dismissed),
    });
  }

  const projectSkills = owned.template.skills.map((s) => s.skill);
  const lacking: Array<{
    skill: (typeof projectSkills)[number];
    status: 'missing' | 'weak';
    confidence: number;
  }> = [];

  for (const sk of projectSkills) {
    const found = userSkillMap.get(sk.id);
    if (!found || found.dismissed || found.confidence <= 0) {
      lacking.push({ skill: sk, status: 'missing', confidence: 0 });
    } else if (found.confidence < threshold) {
      lacking.push({ skill: sk, status: 'weak', confidence: found.confidence });
    }
  }

  if (lacking.length === 0) {
    return {
      success: true,
      totalProjectSkills: projectSkills.length,
      missingSkills: [],
    };
  }

  const lackingSkillIds = lacking.map((l) => l.skill.id);
  const links = await prisma.youtubeLink.findMany({
    where: {
      kind: 'SKILL',
      skillId: { in: lackingSkillIds },
    },
    orderBy: { qualityScore: 'desc' },
    select: {
      id: true,
      skillId: true,
      url: true,
      title: true,
      channel: true,
      qualityScore: true,
    },
  });

  const videosBySkill = new Map<string, ProjectYoutubeLinkItem[]>();
  const maxVideosPerSkill = config.learningPath.videosPerSkill;
  for (const link of links) {
    if (!link.skillId) continue;
    const list = videosBySkill.get(link.skillId) ?? [];
    if (list.length < maxVideosPerSkill) {
      list.push({
        id: link.id,
        url: link.url,
        title: link.title,
        channel: link.channel,
        qualityScore: link.qualityScore,
      });
      videosBySkill.set(link.skillId, list);
    }
  }

  const missingSkills: ProjectMissingSkillItem[] = lacking.map((entry) => {
    const rawRes = Array.isArray(entry.skill.resources) ? entry.skill.resources : [];
    const safeResources: ProjectSkillResourceItem[] = rawRes
      .filter(
        (r): r is { title: string; url: string; type?: string } =>
          Boolean(
            r &&
              typeof r === 'object' &&
              typeof (r as { title?: unknown }).title === 'string' &&
              typeof (r as { url?: unknown }).url === 'string' &&
              (r as { url: string }).url.startsWith('https://'),
          ),
      )
      .map((r) => ({
        title: r.title,
        url: r.url,
        type:
          r.type === 'guide' || r.type === 'course' || r.type === 'reference'
            ? r.type
            : 'docs',
      }));

    return {
      skillId: entry.skill.id,
      slug: entry.skill.slug,
      name: entry.skill.name,
      category: entry.skill.category,
      status: entry.status,
      confidence: entry.confidence,
      videos: videosBySkill.get(entry.skill.id) ?? [],
      resources: safeResources,
    };
  });

  return {
    success: true,
    totalProjectSkills: projectSkills.length,
    missingSkills,
  };
}
