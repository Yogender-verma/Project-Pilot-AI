import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import {
  getActivityWindowStartUtc,
  getLocalDateString,
  shiftIsoDate,
} from '@/lib/readiness/pure';
import { detectAndSuggestMilestonesForPush } from '@/lib/github/milestones';
import { applyCommitMessageMatchesToProject } from '@/lib/github/commitCompletion';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';
import { getGithubOctokitForUser } from './client';

export interface PollCommitsResult {
  connected: boolean;
  polledRepos: number;
  skippedByInterval: boolean;
  newCommits: number;
  milestonesDetected: number;
  rateLimited: boolean;
  resetAt?: string;
  apiCallsUsed: number;
  rateLimitRemaining: number | null;
}

function parseRateLimitHeaders(headers?: Record<string, unknown>): {
  remaining: number | null;
  resetAt?: string;
} {
  if (!headers) return { remaining: null };
  const rawRem = headers['x-ratelimit-remaining'];
  const rawReset = headers['x-ratelimit-reset'];
  const parsedRem =
    rawRem !== undefined && rawRem !== null && rawRem !== '' ? Number(rawRem) : NaN;
  const remaining = Number.isFinite(parsedRem) ? parsedRem : null;
  const parsedReset =
    rawReset !== undefined && rawReset !== null && rawReset !== '' ? Number(rawReset) : NaN;
  const resetAt = Number.isFinite(parsedReset)
    ? new Date(parsedReset * 1000).toISOString()
    : undefined;
  return { remaining, resetAt };
}

function isGithubRateLimitError(err: unknown): { limited: boolean; resetAt?: string } {
  if (!err || typeof err !== 'object') return { limited: false };
  const e = err as { status?: number; response?: { headers?: Record<string, unknown> } };
  const parsed = parseRateLimitHeaders(e.response?.headers);
  if ((e.status === 403 || e.status === 429) && (parsed.remaining === 0 || e.status === 429)) {
    return { limited: true, resetAt: parsed.resetAt };
  }
  return { limited: false };
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(workers);
}

/**
 * Polls GitHub commits authored by the connected user across all cached repos
 * (for ActivityDay heatmap/streak with cross-repo SHA deduplication) and runs
 * milestone detection strictly for repos linked to UserProjects.
 */
export async function pollUserLinkedRepoCommits(
  userId: string,
  options?: {
    force?: boolean;
    projectId?: string;
    now?: Date;
    pushedAtByRepo?: Record<string, string | null>;
  },
): Promise<PollCommitsResult> {
  const now = options?.now ?? new Date();
  const githubLimits = await getConfig('githubLimits');

  const conn = await getGithubOctokitForUser(userId);
  if (!conn) {
    return {
      connected: false,
      polledRepos: 0,
      skippedByInterval: false,
      newCommits: 0,
      milestonesDetected: 0,
      rateLimited: false,
      apiCallsUsed: 0,
      rateLimitRemaining: null,
    };
  }

  const [userRow, linkedProjects, allCacheRows] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    }),
    prisma.userProject.findMany({
      where: {
        userId,
        repoFullName: { not: null },
        ...(options?.projectId ? { id: options.projectId } : {}),
      },
      select: {
        id: true,
        repoFullName: true,
      },
    }),
    prisma.githubRepoCache.findMany({
      where: { userId },
      select: {
        repoFullName: true,
        commitsEtag: true,
        lastCommitSha: true,
        lastCommitPolledAt: true,
      },
    }),
  ]);

  const validLinked = linkedProjects.filter(
    (p): p is { id: string; repoFullName: string } => Boolean(p.repoFullName),
  );
  const projectsByRepo = new Map<string, string[]>();
  for (const proj of validLinked) {
    const list = projectsByRepo.get(proj.repoFullName) ?? [];
    list.push(proj.id);
    projectsByRepo.set(proj.repoFullName, list);
  }

  const repoNameSet = new Set<string>(Array.from(projectsByRepo.keys()));
  if (!options?.projectId) {
    for (const c of allCacheRows) {
      if (c.repoFullName) repoNameSet.add(c.repoFullName);
    }
  }

  const repoNames = Array.from(repoNameSet);
  if (repoNames.length === 0) {
    return {
      connected: true,
      polledRepos: 0,
      skippedByInterval: false,
      newCommits: 0,
      milestonesDetected: 0,
      rateLimited: false,
      apiCallsUsed: 0,
      rateLimitRemaining: null,
    };
  }

  const cacheByRepo = new Map(allCacheRows.map((c) => [c.repoFullName, c]));
  const minIntervalMs = githubLimits.activityPollIntervalMinutes * 60_000;
  const dueRepos = options?.force
    ? repoNames
    : repoNames.filter((repoName) => {
        const last = cacheByRepo.get(repoName)?.lastCommitPolledAt;
        if (!last) return true;
        return now.getTime() - last.getTime() >= minIntervalMs;
      });

  if (dueRepos.length === 0) {
    return {
      connected: true,
      polledRepos: 0,
      skippedByInterval: true,
      newCommits: 0,
      milestonesDetected: 0,
      rateLimited: false,
      apiCallsUsed: 0,
      rateLimitRemaining: null,
    };
  }

  const timeZone = userRow?.timezone || 'UTC';
  const lookbackStartDate = getActivityWindowStartUtc(
    githubLimits.activityLookbackDays,
    timeZone,
    now,
  );
  const lookbackStartIso = lookbackStartDate.toISOString().slice(0, 10);
  // Shift the UTC `since` timestamp back 1 day so local-midnight commits in UTC+ zones are never missed.
  const backfillSinceDate = new Date(`${shiftIsoDate(lookbackStartIso, -1)}T00:00:00.000Z`);

  const maxPages = Math.max(1, Number(githubLimits.maxCommitPagesPerRepo ?? 5));
  const minRemaining = Math.max(0, Number(githubLimits.minRateLimitRemaining ?? 50));

  let polledRepos = 0;
  let milestonesDetected = 0;
  let rateLimited = false;
  let resetAt: string | undefined;
  let apiCallsUsed = 0;
  let rateLimitRemaining: number | null = null;

  const { octokit } = conn;
  const authorFilter = conn.username?.trim() || undefined;

  interface RepoCommitRecord {
    sha: string;
    message: string;
    dateStr: string;
    dayIso: string;
  }
  const perRepoResults: Array<{
    repoFullName: string;
    freshCommits: RepoCommitRecord[];
    newEtag: string | null;
    latestSha: string | null;
  }> = [];

  await runWithConcurrency(dueRepos, githubLimits.maxConcurrency, async (repoFullName) => {
    if (rateLimited) return;

    const parts = repoFullName.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return;
    const [owner, repo] = parts;

    const pushedAtRaw = options?.pushedAtByRepo?.[repoFullName];
    if (pushedAtRaw) {
      const pushedMs = Date.parse(pushedAtRaw);
      if (Number.isFinite(pushedMs) && pushedMs < backfillSinceDate.getTime()) {
        try {
          await prisma.githubRepoCache.updateMany({
            where: { userId, repoFullName },
            data: { lastCommitPolledAt: now },
          });
        } catch {
          // Ignore cache touch errors
        }
        return;
      }
    }

    const cached = cacheByRepo.get(repoFullName);
    const isFirstPoll = !cached?.lastCommitPolledAt;
    const sinceDate = cached?.lastCommitPolledAt ?? backfillSinceDate;

    let newEtag: string | null = cached?.commitsEtag ?? null;
    const freshCommits: RepoCommitRecord[] = [];

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (rateLimited) break;

        apiCallsUsed += 1;
        const res = await octokit.repos.listCommits({
          owner,
          repo,
          since: sinceDate.toISOString(),
          per_page: githubLimits.activityCommitPageSize,
          page,
          ...(authorFilter ? { author: authorFilter } : {}),
          ...(page === 1 && cached?.commitsEtag
            ? { headers: { 'If-None-Match': cached.commitsEtag } }
            : {}),
        });

        const hdrInfo = parseRateLimitHeaders(res.headers as Record<string, unknown> | undefined);
        if (hdrInfo.remaining !== null) {
          rateLimitRemaining = hdrInfo.remaining;
          if (hdrInfo.remaining <= minRemaining) {
            rateLimited = true;
            resetAt = hdrInfo.resetAt ?? resetAt;
          }
        }

        if (page === 1) {
          polledRepos += 1;
          if (typeof res.headers?.etag === 'string') {
            newEtag = res.headers.etag;
          }
        }

        const commitsData = Array.isArray(res.data) ? res.data : [];
        let hitLastSha = false;
        for (const c of commitsData) {
          if (!c?.sha) continue;
          if (cached?.lastCommitSha && c.sha === cached.lastCommitSha) {
            hitLastSha = true;
            break;
          }
          const authorLogin = (c as { author?: { login?: string | null } | null }).author?.login;
          if (
            authorFilter &&
            authorLogin &&
            authorLogin.toLowerCase() !== authorFilter.toLowerCase()
          ) {
            continue;
          }

          const dateStr =
            c.commit?.author?.date || c.commit?.committer?.date || now.toISOString();
          const dayIso = getLocalDateString(new Date(dateStr), timeZone);
          if (isFirstPoll && dayIso < lookbackStartIso) {
            continue;
          }
          const message = (c.commit as { message?: string } | undefined)?.message ?? '';
          freshCommits.push({ sha: c.sha, message, dateStr, dayIso });
        }

        if (hitLastSha || commitsData.length < githubLimits.activityCommitPageSize) {
          break;
        }
      }

      perRepoResults.push({
        repoFullName,
        freshCommits,
        newEtag,
        latestSha: freshCommits[0]?.sha ?? cached?.lastCommitSha ?? null,
      });
    } catch (err) {
      const e = err as { status?: number };
      if (e.status === 304) {
        polledRepos += 1;
        try {
          await prisma.githubRepoCache.updateMany({
            where: { userId, repoFullName },
            data: { lastCommitPolledAt: now },
          });
        } catch {
          // Ignore cache touch errors
        }
        return;
      }
      if (e.status === 404 || e.status === 409) {
        return;
      }
      const rl = isGithubRateLimitError(err);
      if (rl.limited) {
        rateLimited = true;
        resetAt = rl.resetAt ?? resetAt;
        rateLimitRemaining = 0;
        return;
      }
      throw err;
    }
  });

  // Deduplicate commit SHAs across all repos so forks/copies count once per user per day.
  const seenShas = new Set<string>();
  const countsByLocalDay = new Map<string, number>();

  for (const repoResult of perRepoResults) {
    for (const fc of repoResult.freshCommits) {
      if (seenShas.has(fc.sha)) continue;
      seenShas.add(fc.sha);
      countsByLocalDay.set(fc.dayIso, (countsByLocalDay.get(fc.dayIso) ?? 0) + 1);
    }
  }

  for (const [dayIso, commitCount] of countsByLocalDay.entries()) {
    const [y, m, d] = dayIso.split('-').map(Number);
    const activityDate = new Date(Date.UTC(y, m - 1, d));
    await prisma.activityDay.upsert({
      where: { userId_date: { userId, date: activityDate } },
      update: { commits: { increment: commitCount } },
      create: {
        userId,
        date: activityDate,
        commits: commitCount,
        milestones: 0,
      },
    });
  }

  for (const repoResult of perRepoResults) {
    const { repoFullName, freshCommits, newEtag, latestSha } = repoResult;
    const projectIds = projectsByRepo.get(repoFullName) ?? [];

    // Milestone detection stays scoped strictly to repos linked to a UserProject.
    if (freshCommits.length > 0 && projectIds.length > 0) {
      const hasCommitMessages = freshCommits.some((fc) => fc.message.trim().length > 0);
      for (const userProjectId of projectIds) {
        if (hasCommitMessages && typeof prisma.userMilestone?.updateMany === 'function') {
          const matched = await applyCommitMessageMatchesToProject({
            userId,
            userProjectId,
            repoFullName,
            commits: freshCommits,
            timeZone,
            maxExtraSuffixChars: githubLimits.commitMaxExtraSuffixChars,
          });
          milestonesDetected += matched.completedCount;
        }
        const det = await detectAndSuggestMilestonesForPush({
          userId,
          userProjectId,
          repoFullName,
          commitSha: freshCommits[0].sha,
        });
        milestonesDetected += det.suggestedCount;
      }
    }

    await prisma.githubRepoCache.upsert({
      where: { userId_repoFullName: { userId, repoFullName } },
      update: {
        commitsEtag: newEtag,
        ...(freshCommits.length > 0 && latestSha ? { lastCommitSha: latestSha } : {}),
        lastCommitPolledAt: now,
      },
      create: {
        userId,
        repoFullName,
        languages: {} as Prisma.InputJsonValue,
        topics: [],
        commitsEtag: newEtag,
        lastCommitSha: latestSha,
        lastCommitPolledAt: now,
      },
    });
  }

  const totalNewCommits = seenShas.size;
  if (totalNewCommits > 0) {
    await rebuildUserSkills(userId, { useAi: false });
    try {
      await computeAndSaveReadiness(userId);
    } catch (err) {
      if (!isNoValidDreamRoleError(err)) throw err;
    }
  }

  return {
    connected: true,
    polledRepos,
    skippedByInterval: false,
    newCommits: totalNewCommits,
    milestonesDetected,
    rateLimited,
    resetAt,
    apiCallsUsed,
    rateLimitRemaining,
  };
}
