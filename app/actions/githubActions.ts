'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuthenticatedDbUserId } from '@/lib/auth/serverUser';
import { getConfig } from '@/lib/config';
import { getActivityWindowStartUtc } from '@/lib/readiness/pure';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { formatRateLimitMessage } from '@/lib/rateLimitUtils';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { inngest } from '@/lib/inngest/client';
import {
  disconnectGithubConnection,
  getGithubOctokitForUser,
  pollUserLinkedRepoCommits,
  scanUserGithubRepos,
} from '@/lib/github';
import {
  getGithubSyncStatus,
  markGithubSyncFinished,
  markGithubSyncStarted,
} from '@/lib/github/syncState';
import { updateManualMilestone } from '@/lib/roadmap';

const linkRepoSchema = z.object({
  userProjectId: z.string().min(1),
  repoFullName: z.string().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/, 'Expected owner/repo format'),
});

const confirmSuggestedSchema = z.object({
  userMilestoneId: z.string().min(1),
});

async function getAuthenticatedDbUserId(): Promise<string> {
  return requireAuthenticatedDbUserId();
}

export async function syncGithubReposAction() {
  const userId = await requireAuthenticatedDbUserId();
  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `github-sync:${userId}`,
    limit: rateLimits.githubSyncMax,
    windowMs: rateLimits.githubSyncWindowMs,
  });
  if (!rate.allowed) {
    const { message } = formatRateLimitMessage('GitHub sync requests', rate.resetAt);
    return {
      success: false as const,
      connected: true,
      scannedRepos: 0,
      cacheHits: 0,
      rateLimited: true,
      newCommits: 0,
      milestonesDetected: 0,
      error: message,
    };
  }

  await markGithubSyncStarted(userId);
  if (process.env.INNGEST_EVENT_KEY?.trim()) {
    try {
      await inngest.send({
        name: 'github/sync.requested',
        data: { userId },
      });
      return {
        connected: true,
        queued: true,
        syncStatus: 'SYNCING' as const,
        scannedRepos: 0,
        cacheHits: 0,
        rateLimited: false,
        newCommits: 0,
        milestonesDetected: 0,
      };
    } catch {
      // Fall back to inline execution if event dispatch fails
    }
  }

  try {
    const scanRes = await scanUserGithubRepos(userId);
    const pollRes = await pollUserLinkedRepoCommits(userId, {
      force: true,
      pushedAtByRepo: scanRes.pushedAtByRepo,
    }).catch(() => null);
    invalidateUserSummaryCache(userId);
    return {
      ...scanRes,
      syncStatus: 'IDLE' as const,
      rateLimited: Boolean(scanRes.rateLimited || pollRes?.rateLimited),
      newCommits: pollRes?.newCommits ?? 0,
      milestonesDetected: pollRes?.milestonesDetected ?? 0,
      apiCallsUsed: (scanRes.apiCallsUsed ?? 0) + (pollRes?.apiCallsUsed ?? 0),
      rateLimitRemaining: pollRes?.rateLimitRemaining ?? scanRes.rateLimitRemaining ?? null,
    };
  } finally {
    await markGithubSyncFinished(userId);
  }
}

export async function disconnectGithubAction() {
  const userId = await requireAuthenticatedDbUserId({ strict: true });
  await disconnectGithubConnection(userId);
  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

export async function linkGithubRepoToProject(input: unknown) {
  const parsed = linkRepoSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid repository or project input.' };
  }

  const userId = await getAuthenticatedDbUserId();
  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `github-link:${userId}`,
    limit: rateLimits.githubSyncMax,
    windowMs: rateLimits.githubSyncWindowMs,
  });
  if (!rate.allowed) {
    const { message } = formatRateLimitMessage('repository link requests', rate.resetAt);
    return { success: false as const, error: message };
  }

  const ownedProject = await prisma.userProject.findFirst({
    where: { id: parsed.data.userProjectId, userId },
    select: { id: true },
  });
  if (!ownedProject) {
    return { success: false as const, error: 'Project not found or unauthorized.' };
  }

  const conn = await getGithubOctokitForUser(userId);
  if (!conn) {
    return { success: false as const, error: 'Connect GitHub to link a repository.' };
  }

  const [owner, repo] = parsed.data.repoFullName.split('/');
  try {
    const repoRes = await conn.octokit.repos.get({ owner, repo });
    const perms = repoRes.data.permissions;
    const isOwner = conn.username && repoRes.data.owner.login.toLowerCase() === conn.username.toLowerCase();
    if (!isOwner && !perms?.push && !perms?.admin) {
      return { success: false as const, error: 'You do not have write access to this repository.' };
    }
  } catch {
    return { success: false as const, error: 'Repository not accessible with your GitHub account.' };
  }

  const updated = await prisma.userProject.update({
    where: { id: ownedProject.id },
    data: { repoFullName: parsed.data.repoFullName },
  });

  invalidateUserSummaryCache(userId);
  return { success: true as const, project: updated };
}

export async function unlinkGithubRepoFromProjectAction(input: unknown) {
  const parsed = z.object({ userProjectId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid project id.' };
  }

  const userId = await getAuthenticatedDbUserId();
  const owned = await prisma.userProject.findFirst({
    where: { id: parsed.data.userProjectId, userId },
    select: { id: true },
  });
  if (!owned) {
    return { success: false as const, error: 'Project not found or unauthorized.' };
  }

  const updated = await prisma.userProject.update({
    where: { id: owned.id },
    data: { repoFullName: null },
  });

  invalidateUserSummaryCache(userId);
  return { success: true as const, project: updated };
}

export async function confirmSuggestedMilestoneAction(input: unknown) {
  const parsed = confirmSuggestedSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid milestone id.' };
  }

  const userId = await getAuthenticatedDbUserId();
  const res = await updateManualMilestone({
    userId,
    userMilestoneId: parsed.data.userMilestoneId,
    completed: true,
  });
  invalidateUserSummaryCache(userId);
  return { success: true as const, ...res };
}

export async function dismissSuggestedMilestoneAction(input: unknown) {
  const parsed = confirmSuggestedSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid milestone id.' };
  }

  const userId = await getAuthenticatedDbUserId();
  const res = await prisma.userMilestone.updateMany({
    where: {
      id: parsed.data.userMilestoneId,
      userProject: { userId },
    },
    data: {
      suggested: false,
      source: 'MANUAL',
    },
  });

  if (res.count === 0) {
    return { success: false as const, error: 'Milestone not found or unauthorized.' };
  }

  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

export interface GithubCachedRepoItem {
  repoFullName: string;
  languages: Record<string, number>;
  topics: string[];
  fetchedAt: string;
  linkedProject: { id: string; title: string } | null;
}

export interface GithubLanguageBreakdown {
  name: string;
  bytes: number;
  sharePct: number;
}

export interface GithubActivityDayItem {
  date: string;
  commits: number;
  milestones: number;
}

export interface GithubReposDetail {
  connected: boolean;
  username: string | null;
  connectedAt: string | null;
  lastSyncAt: string | null;
  syncStatus?: 'SYNCING' | 'IDLE';
  hasPolledCommits: boolean;
  overallScore: number;
  repos: GithubCachedRepoItem[];
  languages: GithubLanguageBreakdown[];
  activityDays: GithubActivityDayItem[];
}

/**
 * Returns detailed repository cache and lookback commit activity from DB for the signed-in user.
 */
export async function getGithubReposDetailAction(): Promise<GithubReposDetail> {
  const userId = await getAuthenticatedDbUserId();

  const [githubLimits, userRow, syncStatus] = await Promise.all([
    getConfig('githubLimits'),
    prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    }),
    getGithubSyncStatus(userId),
  ]);
  const since = getActivityWindowStartUtc(
    githubLimits.activityLookbackDays,
    userRow?.timezone || 'UTC',
  );

  const [account, repos, activityRows, projects, latestSnapshot] = await Promise.all([
    prisma.connectedAccount.findUnique({
      where: { userId_provider: { userId, provider: 'GITHUB' } },
      select: { username: true, connectedAt: true },
    }),
    prisma.githubRepoCache.findMany({
      where: { userId },
      orderBy: { fetchedAt: 'desc' },
      take: Math.max(100, githubLimits.maxRepos * 2),
      select: {
        repoFullName: true,
        languages: true,
        topics: true,
        fetchedAt: true,
        lastCommitPolledAt: true,
      },
    }),
    prisma.activityDay.findMany({
      where: { userId, date: { gte: since } },
      orderBy: { date: 'asc' },
      select: { date: true, commits: true, milestones: true },
    }),
    prisma.userProject.findMany({
      where: { userId, repoFullName: { not: null } },
      select: {
        id: true,
        repoFullName: true,
        template: { select: { title: true } },
      },
    }),
    prisma.readinessSnapshot.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { total: true },
    }),
  ]);

  const projectByRepo = new Map<string, { id: string; title: string }>();
  for (const proj of projects) {
    if (proj.repoFullName && !projectByRepo.has(proj.repoFullName)) {
      projectByRepo.set(proj.repoFullName, {
        id: proj.id,
        title: proj.template.title,
      });
    }
  }

  const langTotals = new Map<string, number>();
  for (const repo of repos) {
    const langs = (repo.languages && typeof repo.languages === 'object'
      ? repo.languages
      : {}) as Record<string, number>;
    for (const [lang, bytes] of Object.entries(langs)) {
      langTotals.set(lang, (langTotals.get(lang) ?? 0) + Number(bytes || 0));
    }
  }

  const totalBytes = Array.from(langTotals.values()).reduce((sum, n) => sum + n, 0) || 1;
  const languages = Array.from(langTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, bytes]) => ({
      name,
      bytes,
      sharePct: Math.round((bytes / totalBytes) * 100),
    }));

  const hasPolledCommits = repos.some((r) => Boolean(r.lastCommitPolledAt));
  const latestSyncAt =
    repos[0]?.fetchedAt?.toISOString() ??
    (account?.connectedAt ? account.connectedAt.toISOString() : null);

  return {
    connected: Boolean(account),
    username: account?.username ?? null,
    connectedAt: account?.connectedAt ? account.connectedAt.toISOString() : null,
    lastSyncAt: latestSyncAt,
    ...(account || syncStatus === 'SYNCING' ? { syncStatus } : {}),
    hasPolledCommits,
    overallScore: latestSnapshot?.total ?? 0,
    repos: repos.map((r) => ({
      repoFullName: r.repoFullName,
      languages: (r.languages && typeof r.languages === 'object'
        ? r.languages
        : {}) as Record<string, number>,
      topics: r.topics,
      fetchedAt: r.fetchedAt.toISOString(),
      linkedProject: projectByRepo.get(r.repoFullName) ?? null,
    })),
    languages,
    activityDays: activityRows.map((d) => ({
      date: d.date.toISOString().slice(0, 10),
      commits: d.commits,
      milestones: d.milestones,
    })),
  };
}
