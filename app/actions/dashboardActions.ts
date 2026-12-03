'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import {
  getAuthenticatedDbUser,
  requireAuthenticatedDbUserId,
} from '@/lib/auth/serverUser';
import { getConfig } from '@/lib/config';
import { cachedUserSummary } from '@/lib/cache/userSummaryCache';
import { pollUserLinkedRepoCommits } from '@/lib/github';
import { runInBackground } from '@/lib/async/background';
import {
  computeAndSaveReadiness,
  getActivityWindowStartUtc,
  loadReadinessContext,
  type FullReadinessAssessment,
} from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';
import { getLearningPathForUser, type LearningPathResult } from '@/lib/learning';
import type { UserShellData } from './userActions';

export interface ActivityHeatmapData {
  days: Array<{
    date: string;
    commits: number;
    milestones: number;
    total: number;
  }>;
  readinessTrend: Array<{
    date: string;
    total: number;
    skillsScore: number;
    projectsScore: number;
    consistencyScore: number;
  }>;
}

export interface GithubOverviewSummary {
  connected: boolean;
  repos: Array<{
    repoFullName: string;
    languages: unknown;
    topics: string[];
    fetchedAt: string;
  }>;
}

const heatmapInputSchema = z
  .object({
    days: z.number().int().min(7).max(365).optional(),
  })
  .default({});

const readinessHistoryInputSchema = z
  .object({
    roleId: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(90).default(30),
  })
  .default({ limit: 30 });

async function requireDbUserId(): Promise<string> {
  return requireAuthenticatedDbUserId();
}

/**
 * Returns daily activity counts (ActivityDay) and readiness snapshot trend for the signed-in user.
 */
export async function getActivityHeatmapAction(input?: unknown) {
  const userId = await requireDbUserId();
  const parsed = heatmapInputSchema.safeParse(input ?? {});

  const [githubLimits, userRow] = await Promise.all([
    getConfig('githubLimits'),
    prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    }),
  ]);
  const days = parsed.success && parsed.data.days ? parsed.data.days : githubLimits.activityLookbackDays;

  runInBackground(() => pollUserLinkedRepoCommits(userId));

  const since = getActivityWindowStartUtc(days, userRow?.timezone || 'UTC');

  const [activityRows, snapshotRows] = await Promise.all([
    prisma.activityDay.findMany({
      where: {
        userId,
        date: { gte: since },
      },
      orderBy: { date: 'asc' },
      select: {
        date: true,
        commits: true,
        milestones: true,
      },
    }),
    prisma.readinessSnapshot.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      take: 30,
      select: {
        total: true,
        skillsScore: true,
        projectsScore: true,
        consistencyScore: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    days: activityRows.map((row) => ({
      date: row.date.toISOString().slice(0, 10),
      commits: row.commits,
      milestones: row.milestones,
      total: row.commits + row.milestones,
    })),
    readinessTrend: snapshotRows.map((snap) => ({
      date: snap.createdAt.toISOString(),
      total: snap.total,
      skillsScore: snap.skillsScore,
      projectsScore: snap.projectsScore,
      consistencyScore: snap.consistencyScore,
    })),
  };
}

/**
 * Returns ReadinessSnapshot history scoped to the authenticated user (and optional roleId).
 */
export async function getReadinessHistoryAction(input?: unknown) {
  const userId = await requireDbUserId();
  const parsed = readinessHistoryInputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return { snapshots: [] };
  }

  const { roleId, limit } = parsed.data;
  const rows = await prisma.readinessSnapshot.findMany({
    where: {
      userId,
      ...(roleId ? { roleId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: {
      id: true,
      roleId: true,
      total: true,
      skillsScore: true,
      projectsScore: true,
      consistencyScore: true,
      createdAt: true,
    },
  });

  return {
    snapshots: rows.map((row) => ({
      id: row.id,
      roleId: row.roleId,
      total: row.total,
      skillsScore: row.skillsScore,
      projectsScore: row.projectsScore,
      consistencyScore: row.consistencyScore,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/**
 * Single batched overview payload for /dashboard so the home view loads in 1 Server Action
 * instead of 6+ sequential/duplicate RPCs and never blocks on GitHub polling.
 */
export async function getDashboardOverviewAction() {
  const dbUser = await getAuthenticatedDbUser();
  const cacheConfig = await getConfig('cache');

  return cachedUserSummary(['dashboard-overview'], dbUser.id, cacheConfig.userSummarySeconds, async () => {
    const userRow = await prisma.user.findUnique({
      where: { id: dbUser.id },
      select: {
        id: true,
        fullName: true,
        username: true,
        email: true,
        imageUrl: true,
        dreamRole: true,
        targetRoleId: true,
        weeklyHours: true,
        githubUrl: true,
        linkedinUrl: true,
        linkedinText: true,
        portfolioUrl: true,
        timezone: true,
        onboardingCompleted: true,
        portfolioPublic: true,
        deletedAt: true,
        connectedAccounts: {
          where: { provider: 'GITHUB' },
          select: { username: true },
        },
        resumeProfile: {
          select: { status: true },
        },
        userSkills: {
          select: {
            skillId: true,
            confidence: true,
            evidence: true,
          },
        },
        userProjects: {
          select: {
            templateId: true,
            status: true,
            progressPct: true,
          },
        },
        githubRepoCache: {
          orderBy: { fetchedAt: 'desc' },
          select: {
            repoFullName: true,
            languages: true,
            topics: true,
            fetchedAt: true,
          },
        },
        readinessSnapshots: {
          orderBy: { createdAt: 'desc' },
          take: 30,
          select: {
            total: true,
            skillsScore: true,
            projectsScore: true,
            consistencyScore: true,
            createdAt: true,
          },
        },
        userRoadmaps: {
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            roleId: true,
            projects: {
              orderBy: { rank: 'asc' },
              select: {
                id: true,
                status: true,
                progressPct: true,
                rank: true,
                whyForYou: true,
                template: {
                  select: {
                    id: true,
                    level: true,
                    orderIndex: true,
                    title: true,
                    summary: true,
                    estimatedHours: true,
                    readinessImpact: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!userRow) throw new Error('User record not found');

    let assessment: FullReadinessAssessment | null = null;
    let learningPath: LearningPathResult = {
      roleSlug: '',
      roleName: '',
      items: [],
      noValidDreamRole: false,
    };
    let activityDays: Array<{ date: Date; commits: number; milestones: number }> = [];
    let resolvedRoleSlug: string | null = null;
    let resolvedRoleName: string | null = null;
    let noValidDreamRole = false;

    try {
      const ctx = await loadReadinessContext(userRow.id, undefined, {
        id: userRow.id,
        targetRoleId: userRow.targetRoleId,
        timezone: userRow.timezone,
        userSkills: userRow.userSkills,
        userProjects: userRow.userProjects,
      });
      assessment = await computeAndSaveReadiness(userRow.id, undefined, { context: ctx });
      learningPath = await getLearningPathForUser(userRow.id, assessment);
      activityDays = ctx.activityDays;
      resolvedRoleSlug = assessment.roleSlug;
      resolvedRoleName = assessment.roleName;
    } catch (err) {
      if (!isNoValidDreamRoleError(err)) {
        throw err;
      }
      noValidDreamRole = true;
      learningPath = {
        roleSlug: '',
        roleName: '',
        items: [],
        noValidDreamRole: true,
      };
      const consistencyConfig = await getConfig('consistency');
      const windowStart = getActivityWindowStartUtc(
        consistencyConfig.windowDays,
        userRow.timezone,
        new Date(),
      );
      activityDays = await prisma.activityDay.findMany({
        where: {
          userId: userRow.id,
          date: { gte: windowStart },
        },
        select: { date: true, commits: true, milestones: true },
      });
    }

    const ghAccount = userRow.connectedAccounts[0] ?? null;
    if (ghAccount) {
      runInBackground(() => pollUserLinkedRepoCommits(userRow.id));
    }

    const latestRoadmap = userRow.userRoadmaps[0] ?? null;
    const searchableProjects = (latestRoadmap?.projects ?? []).map((p) => ({
      id: p.id,
      title: p.template.title,
      description: p.template.summary,
    }));

    const shell: UserShellData = {
      id: userRow.id,
      fullName: userRow.fullName,
      username: userRow.username,
      email: userRow.email,
      imageUrl: userRow.imageUrl,
      dreamRole: userRow.dreamRole,
      targetRoleId: userRow.targetRoleId,
      targetRoleSlug: resolvedRoleSlug,
      targetRoleName: resolvedRoleName,
      weeklyHours: userRow.weeklyHours,
      githubUrl: userRow.githubUrl,
      linkedinUrl: userRow.linkedinUrl,
      linkedinText: userRow.linkedinText,
      portfolioUrl: userRow.portfolioUrl ?? null,
      timezone: userRow.timezone,
      onboardingCompleted: userRow.onboardingCompleted,
      portfolioPublic: userRow.portfolioPublic,
      deletedAt: userRow.deletedAt ? userRow.deletedAt.toISOString() : null,
      hasGithub: Boolean(ghAccount),
      githubUsername: ghAccount?.username ?? null,
      resumeStatus: userRow.resumeProfile?.status ?? null,
      roadmapStatus: latestRoadmap?.status ?? null,
      readinessTotal: assessment?.readiness.total ?? 0,
      searchableProjects,
    };

    const heatmap: ActivityHeatmapData = {
      days: activityDays
        .map((row) => ({
          date: row.date.toISOString().slice(0, 10),
          commits: row.commits,
          milestones: row.milestones,
          total: row.commits + row.milestones,
        }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      readinessTrend: [...userRow.readinessSnapshots]
        .reverse()
        .map((snap) => ({
          date: snap.createdAt.toISOString(),
          total: snap.total,
          skillsScore: snap.skillsScore,
          projectsScore: snap.projectsScore,
          consistencyScore: snap.consistencyScore,
        })),
    };

    const githubDetail: GithubOverviewSummary = {
      connected: Boolean(ghAccount),
      repos: userRow.githubRepoCache.map((r) => ({
        repoFullName: r.repoFullName,
        languages: r.languages,
        topics: r.topics,
        fetchedAt: r.fetchedAt.toISOString(),
      })),
    };

    return {
      shell,
      assessment,
      noValidDreamRole,
      roadmap: latestRoadmap
        ? {
            id: latestRoadmap.id,
            status: latestRoadmap.status,
            roleId: latestRoadmap.roleId,
            projects: latestRoadmap.projects,
          }
        : null,
      heatmap,
      githubDetail,
      learningPath,
    };
  });
}
