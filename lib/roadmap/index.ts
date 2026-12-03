import 'server-only';
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { generateStructuredJson } from '@/lib/ai/client';
import { buildRoadmapWhyPrompt } from '@/lib/ai/prompts';
import { roadmapWhyForYouSchema } from '@/lib/ai/schemas';
import { computeSkillGap, getLocalDateString, type RoleSkillInput, type UserSkillConfidence } from '@/lib/readiness/pure';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { emitPlatformNotification } from '@/lib/notifications/emit';
import { parseStoredEvidence } from '@/lib/skills/rebuild';
import {
  selectRoadmapTemplates,
  type ProjectLevelValue,
  type SelectableTemplate,
  type SelectedTemplateResult,
} from './select';

export type RoadmapShortfall = {
  level: ProjectLevelValue;
  requested: number;
  available: number;
};

export type PreparedRoadmapPlan =
  | {
      skipped: true;
      roadmapId: string;
      roleId: string;
      skillsHash: string;
      shortfalls: RoadmapShortfall[];
    }
  | {
      skipped: false;
      roleId: string;
      skillsHash: string;
      shortfalls: RoadmapShortfall[];
      selected: Array<{
        templateId: string;
        rank: number;
        whyForYou: string;
        milestoneTemplateIds: string[];
      }>;
    };

export function computeRoadmapSkillsHash(params: {
  roleId: string;
  userSkills: Array<{ skillId: string; confidence: number }>;
  completedTemplateIds: string[];
}): string {
  const canonical = {
    roleId: params.roleId,
    skills: [...params.userSkills]
      .sort((a, b) => a.skillId.localeCompare(b.skillId))
      .map((s) => `${s.skillId}:${s.confidence.toFixed(2)}`),
    completed: [...params.completedTemplateIds].sort(),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function buildFallbackWhyForYou(
  roleName: string,
  item: SelectedTemplateResult,
): string {
  if (item.matchedMissingSkills.length > 0) {
    return `Builds hands-on mastery in ${item.matchedMissingSkills.slice(0, 3).join(', ')} to close key gaps for ${roleName}.`;
  }
  return `Strengthens core ${roleName} skills (${item.template.skillNames.slice(0, 3).join(', ')}) through practical delivery.`;
}

export async function generateBatchedWhyForYou(params: {
  roleName: string;
  topMissingSkillNames: string[];
  selected: SelectedTemplateResult[];
  jsonTimeoutMs: number;
}): Promise<Map<string, string>> {
  const { roleName, topMissingSkillNames, selected, jsonTimeoutMs } = params;
  const fallbackMap = new Map<string, string>();
  for (const item of selected) {
    fallbackMap.set(item.template.id, buildFallbackWhyForYou(roleName, item));
  }

  if (selected.length === 0) return fallbackMap;

  const aiResult = await generateStructuredJson({
    prompt: buildRoadmapWhyPrompt({
      roleName,
      topMissingSkillNames,
      projects: selected.map((item) => ({
        templateId: item.template.id,
        title: item.template.title,
        level: item.template.level,
        matchedMissingSkills: item.matchedMissingSkills,
      })),
    }),
    schema: roadmapWhyForYouSchema,
    timeoutMs: jsonTimeoutMs,
    fallback: () => ({
      reasons: selected.map((item) => ({
        templateId: item.template.id,
        whyForYou: fallbackMap.get(item.template.id)!,
      })),
    }),
  });

  for (const r of aiResult.data.reasons) {
    if (fallbackMap.has(r.templateId) && r.whyForYou.trim()) {
      fallbackMap.set(r.templateId, r.whyForYou.trim());
    }
  }

  return fallbackMap;
}

export async function prepareRoadmapPlan(
  userId: string,
  overrideRoleId?: string,
): Promise<PreparedRoadmapPlan> {
  const [config, user] = await Promise.all([
    getAllConfig(),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        targetRoleId: true,
        userSkills: {
          select: { skillId: true, confidence: true, evidence: true },
        },
        userProjects: {
          select: { id: true, templateId: true, status: true },
        },
      },
    }),
  ]);

  if (!user) throw new Error('User not found.');

  const resolvedRoleId = overrideRoleId || user.targetRoleId;
  const role = resolvedRoleId
    ? await prisma.role.findUnique({
        where: { id: resolvedRoleId },
        include: {
          skills: {
            include: { skill: { select: { id: true, slug: true, name: true } } },
          },
          templates: {
            include: {
              skills: {
                include: { skill: { select: { id: true, name: true } } },
              },
              milestones: {
                select: { id: true, orderIndex: true },
                orderBy: { orderIndex: 'asc' },
              },
            },
          },
        },
      })
    : await prisma.role.findFirst({
        where: { isActive: true },
        orderBy: { slug: 'asc' },
        include: {
          skills: {
            include: { skill: { select: { id: true, slug: true, name: true } } },
          },
          templates: {
            include: {
              skills: {
                include: { skill: { select: { id: true, name: true } } },
              },
              milestones: {
                select: { id: true, orderIndex: true },
                orderBy: { orderIndex: 'asc' },
              },
            },
          },
        },
      });

  if (!role) throw new Error('Target role not found.');

  const userSkillsMap = new Map<string, UserSkillConfidence>();
  const activeSkillsForHash: Array<{ skillId: string; confidence: number }> = [];
  for (const us of user.userSkills) {
    const meta = parseStoredEvidence(us.evidence);
    userSkillsMap.set(us.skillId, { confidence: us.confidence, dismissed: meta.dismissed });
    if (!meta.dismissed && us.confidence > 0) {
      activeSkillsForHash.push({ skillId: us.skillId, confidence: us.confidence });
    }
  }

  const completedTemplateIds = new Set(
    user.userProjects.filter((up) => up.status === 'COMPLETED').map((up) => up.templateId),
  );

  const skillsHash = computeRoadmapSkillsHash({
    roleId: role.id,
    userSkills: activeSkillsForHash,
    completedTemplateIds: Array.from(completedTemplateIds),
  });

  const existingRoadmap = await prisma.userRoadmap.findUnique({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    select: { id: true, status: true, skillsHash: true },
  });

  if (existingRoadmap?.status === 'READY' && existingRoadmap.skillsHash === skillsHash) {
    return {
      skipped: true as const,
      roadmapId: existingRoadmap.id,
      roleId: role.id,
      skillsHash,
      shortfalls: [],
    };
  }

  const roleSkills: RoleSkillInput[] = role.skills.map((rs) => ({
    skillId: rs.skillId,
    slug: rs.skill.slug,
    name: rs.skill.name,
    weight: rs.weight,
    isCore: rs.isCore,
  }));

  const gap = computeSkillGap(
    roleSkills,
    userSkillsMap,
    config.extractionThresholds.weakBelow,
  );

  const missingOrWeakWeights = new Map<string, { weight: number; name: string }>();
  for (const entry of [...gap.missing, ...gap.weak]) {
    missingOrWeakWeights.set(entry.skillId, {
      weight: entry.weight * (!entry.isCore ? 1 : config.scoreWeights.coreSkillMultiplier),
      name: entry.name,
    });
  }

  const selectableTemplates: SelectableTemplate[] = role.templates.map((t) => ({
    id: t.id,
    level: t.level,
    orderIndex: t.orderIndex,
    title: t.title,
    summary: t.summary,
    estimatedHours: t.estimatedHours,
    readinessImpact: t.readinessImpact,
    skillIds: t.skills.map((s) => s.skillId),
    skillNames: t.skills.map((s) => s.skill.name),
  }));

  const { selected, shortfalls } = selectRoadmapTemplates({
    templates: selectableTemplates,
    missingOrWeakSkillWeights: missingOrWeakWeights,
    completedTemplateIds,
    projectsPerLevel: config.roadmap.projectsPerLevel,
  });

  const topMissingNames = [...gap.missing, ...gap.weak]
    .slice(0, config.roadmap.topMissingSkillsForWhy)
    .map((s) => s.name);

  const whyByTemplateId = await generateBatchedWhyForYou({
    roleName: role.name,
    topMissingSkillNames: topMissingNames,
    selected,
    jsonTimeoutMs: config.aiLimits.jsonTimeoutMs,
  });

  const milestoneIdsByTemplateId = new Map<string, string[]>();
  for (const t of role.templates) {
    milestoneIdsByTemplateId.set(
      t.id,
      t.milestones.map((m) => m.id),
    );
  }

  return {
    skipped: false as const,
    roleId: role.id,
    skillsHash,
    shortfalls,
    selected: selected.map((item) => ({
      templateId: item.template.id,
      rank: item.rank,
      whyForYou: whyByTemplateId.get(item.template.id) || '',
      milestoneTemplateIds: milestoneIdsByTemplateId.get(item.template.id) || [],
    })),
  };
}

export async function persistRoadmapPlan(
  userId: string,
  plan: PreparedRoadmapPlan,
) {
  if (plan.skipped) {
    return {
      roadmapId: plan.roadmapId,
      roleId: plan.roleId,
      createdProjects: 0,
      shortfalls: plan.shortfalls,
      cached: true,
    };
  }

  const persisted = await prisma.$transaction(async (tx) => {
    const roadmap = await tx.userRoadmap.upsert({
      where: { userId_roleId: { userId, roleId: plan.roleId } },
      update: {
        status: 'READY',
        error: null,
        skillsHash: plan.skillsHash,
        generatedAt: new Date(),
      },
      create: {
        userId,
        roleId: plan.roleId,
        status: 'READY',
        error: null,
        skillsHash: plan.skillsHash,
        generatedAt: new Date(),
      },
      select: { id: true },
    });

    if (plan.selected.length > 0) {
      await tx.userProject.createMany({
        data: plan.selected.map((item) => ({
          userId,
          templateId: item.templateId,
          roadmapId: roadmap.id,
          rank: item.rank,
          whyForYou: item.whyForYou,
        })),
        skipDuplicates: true,
      });

      const templateIds = plan.selected.map((s) => s.templateId);
      const userProjects = await tx.userProject.findMany({
        where: { userId, templateId: { in: templateIds } },
        select: { id: true, templateId: true },
      });

      const projectIdByTemplateId = new Map<string, string>();
      for (const up of userProjects) {
        projectIdByTemplateId.set(up.templateId, up.id);
      }

      // Sync rank, roadmapId, whyForYou on already-existing rows too
      for (const item of plan.selected) {
        const upId = projectIdByTemplateId.get(item.templateId);
        if (!upId) continue;
        await tx.userProject.update({
          where: { id: upId },
          data: {
            roadmapId: roadmap.id,
            rank: item.rank,
            whyForYou: item.whyForYou,
          },
        });
      }

      const milestoneRows: Array<{
        userProjectId: string;
        milestoneTemplateId: string;
      }> = [];
      for (const item of plan.selected) {
        const upId = projectIdByTemplateId.get(item.templateId);
        if (!upId) continue;
        for (const mtId of item.milestoneTemplateIds) {
          milestoneRows.push({
            userProjectId: upId,
            milestoneTemplateId: mtId,
          });
        }
      }

      if (milestoneRows.length > 0) {
        await tx.userMilestone.createMany({
          data: milestoneRows,
          skipDuplicates: true,
        });
      }
    }

    return {
      roadmapId: roadmap.id,
      roleId: plan.roleId,
      createdProjects: plan.selected.length,
      shortfalls: plan.shortfalls,
      cached: false,
    };
  });

  await emitPlatformNotification({
    userId,
    title: 'Roadmap ready',
    message: 'Your personalized project roadmap is ready.',
    type: 'roadmap_ready',
    dedupeKey: `roadmap-ready:${persisted.roadmapId}:${plan.skillsHash}`,
    link: '/dashboard/roadmaps',
  }).catch(() => {});

  return persisted;
}

/**
 * Generates or returns cached idempotent roadmap for userId & roleId.
 */
export async function generateRoadmapForUser(userId: string, overrideRoleId?: string) {
  const plan = await prepareRoadmapPlan(userId, overrideRoleId);
  return persistRoadmapPlan(userId, plan);
}

/**
 * Marks a manual milestone complete/incomplete and recomputes progressPct,
 * project status, ActivityDay(milestones), and ReadinessSnapshot in one flow.
 */
export async function updateManualMilestone(params: {
  userId: string;
  userMilestoneId: string;
  completed: boolean;
}) {
  const { userId, userMilestoneId, completed } = params;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, timezone: true },
  });
  if (!user) throw new Error('User not found.');

  const owned = await prisma.userMilestone.findFirst({
    where: {
      id: userMilestoneId,
      userProject: { userId },
    },
    select: {
      id: true,
      status: true,
      userProjectId: true,
      userProject: {
        select: {
          id: true,
          startedAt: true,
          completedAt: true,
        },
      },
    },
  });

  if (!owned) {
    throw new Error('Milestone not found or unauthorized.');
  }

  const todayIso = getLocalDateString(new Date(), user.timezone);
  const [y, m, d] = todayIso.split('-').map(Number);
  const activityDate = new Date(Date.UTC(y, m - 1, d));

  const txResult = await prisma.$transaction(async (tx) => {
    await tx.userMilestone.update({
      where: { id: owned.id },
      data: {
        status: completed ? 'COMPLETED' : 'NOT_STARTED',
        source: 'MANUAL',
        suggested: false,
        completedAt: completed ? new Date() : null,
      },
    });

    const siblings = await tx.userMilestone.findMany({
      where: { userProjectId: owned.userProjectId },
      select: { status: true },
    });

    const totalCount = siblings.length;
    const doneCount = siblings.filter((s) => s.status === 'COMPLETED').length;
    const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
    const nextStatus =
      progressPct === 100
        ? 'COMPLETED'
        : progressPct > 0
          ? 'IN_PROGRESS'
          : 'NOT_STARTED';

    const updatedProject = await tx.userProject.update({
      where: { id: owned.userProjectId },
      data: {
        progressPct,
        status: nextStatus,
        startedAt:
          owned.userProject.startedAt || (nextStatus !== 'NOT_STARTED' ? new Date() : null),
        completedAt: nextStatus === 'COMPLETED' ? new Date() : null,
      },
    });

    if (completed && owned.status !== 'COMPLETED') {
      await tx.activityDay.upsert({
        where: { userId_date: { userId, date: activityDate } },
        update: { milestones: { increment: 1 } },
        create: { userId, date: activityDate, commits: 0, milestones: 1 },
      });
    }

    return updatedProject;
  });

  const assessment = await computeAndSaveReadiness(userId);

  if (completed && owned.status !== 'COMPLETED') {
    await emitPlatformNotification({
      userId,
      title: 'Milestone completed',
      message: 'Milestone progress updated on your project.',
      type: 'milestone_completed',
      dedupeKey: `milestone-completed:${owned.id}`,
      link: `/dashboard/projects/${txResult.id}`,
    }).catch(() => {});
  }
  if (txResult.status === 'COMPLETED') {
    await emitPlatformNotification({
      userId,
      title: 'Project completed',
      message: 'Project reached 100% completion.',
      type: 'project_completed',
      dedupeKey: `user-project-completed:${txResult.id}`,
      link: `/dashboard/projects/${txResult.id}`,
    }).catch(() => {});
  }

  return { project: txResult, assessment };
}

export interface ArchivedRoadmapProjectSummary {
  id: string;
  level: 'EASY' | 'MEDIUM' | 'HARD';
  rank: number;
  title: string;
  progressPct: number;
  completedMilestones: number;
  totalMilestones: number;
}

export interface ArchivedRoadmapSummary {
  id: string;
  roleId: string;
  roleSlug: string;
  roleName: string;
  status: string;
  isCurrent: boolean;
  generatedAt: string | null;
  projectCount: number;
  completedProjects: number;
  completedMilestones: number;
  totalMilestones: number;
  projects: ArchivedRoadmapProjectSummary[];
}

/**
 * Lists all roadmaps owned by userId (active + archived) with minimal columns
 * so switching roles never loses progress and users can inspect/restore saved roadmaps.
 */
export async function listUserRoadmapSummaries(
  userId: string,
  activeRoleId: string | null,
): Promise<ArchivedRoadmapSummary[]> {
  const rows = await prisma.userRoadmap.findMany({
    where: { userId },
    orderBy: [{ updatedAt: 'desc' }],
    select: {
      id: true,
      roleId: true,
      status: true,
      generatedAt: true,
      role: { select: { id: true, slug: true, name: true } },
      projects: {
        where: { userId },
        orderBy: { rank: 'asc' },
        select: {
          id: true,
          rank: true,
          status: true,
          progressPct: true,
          template: { select: { title: true, level: true } },
          milestones: { select: { status: true } },
        },
      },
    },
  });

  return rows.map((row) => {
    let completedProjects = 0;
    let completedMilestones = 0;
    let totalMilestones = 0;

    const projects: ArchivedRoadmapProjectSummary[] = row.projects.map((p) => {
      const total = p.milestones.length;
      const done = p.milestones.filter((m) => m.status === 'COMPLETED').length;
      totalMilestones += total;
      completedMilestones += done;
      if (p.status === 'COMPLETED') completedProjects += 1;

      return {
        id: p.id,
        level: p.template.level,
        rank: p.rank,
        title: p.template.title,
        progressPct: p.progressPct,
        completedMilestones: done,
        totalMilestones: total,
      };
    });

    return {
      id: row.id,
      roleId: row.roleId,
      roleSlug: row.role.slug,
      roleName: row.role.name,
      status: row.status,
      isCurrent: Boolean(activeRoleId && row.roleId === activeRoleId),
      generatedAt: row.generatedAt ? row.generatedAt.toISOString() : null,
      projectCount: projects.length,
      completedProjects,
      completedMilestones,
      totalMilestones,
      projects,
    };
  });
}
