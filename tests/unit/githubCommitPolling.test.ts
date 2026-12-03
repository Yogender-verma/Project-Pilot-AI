import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pollUserLinkedRepoCommits } from '@/lib/github/pollCommits';
import { getActivityWindowStartUtc } from '@/lib/readiness/pure';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { getGithubOctokitForUser } from '@/lib/github/client';
import { detectAndSuggestMilestonesForPush } from '@/lib/github/milestones';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    userProject: { findMany: vi.fn() },
    githubRepoCache: {
      findMany: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    activityDay: { upsert: vi.fn() },
  },
}));

vi.mock('@/lib/github/client', () => ({
  getGithubOctokitForUser: vi.fn(),
}));

vi.mock('@/lib/github/milestones', () => ({
  detectAndSuggestMilestonesForPush: vi.fn(),
}));

vi.mock('@/lib/skills/rebuild', () => ({
  rebuildUserSkills: vi.fn(),
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn(),
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Part 3: GitHub commit polling without webhooks', () => {
  const listCommitsMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'UTC' } as never);
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([
      { id: 'up-1', repoFullName: 'octo/app' },
    ] as never);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.githubRepoCache.upsert).mockResolvedValue({} as never);
    vi.mocked(prisma.activityDay.upsert).mockResolvedValue({} as never);
    vi.mocked(detectAndSuggestMilestonesForPush).mockResolvedValue({
      suggestedCount: 1,
    });
    vi.mocked(rebuildUserSkills).mockResolvedValue({
      added: [],
      updated: [],
      needsConfirmation: [],
    });
    vi.mocked(computeAndSaveReadiness).mockResolvedValue({} as never);
    vi.mocked(getGithubOctokitForUser).mockResolvedValue({
      providerAccountId: 'gh-123',
      username: 'octo',
      octokit: { repos: { listCommits: listCommitsMock } } as never,
    });
  });

  it('creates ActivityDay rows for new commits and triggers milestone detection on latest SHA', async () => {
    const now = new Date('2026-12-01T15:00:00Z');
    listCommitsMock.mockResolvedValueOnce({
      headers: { etag: '"etag-1"' },
      data: [
        { sha: 'sha-2', commit: { author: { date: '2026-12-01T14:00:00Z' } } },
        { sha: 'sha-1', commit: { author: { date: '2026-12-01T10:00:00Z' } } },
      ],
    });

    const res = await pollUserLinkedRepoCommits('u-1', { now });

    expect(res).toMatchObject({
      connected: true,
      polledRepos: 1,
      skippedByInterval: false,
      newCommits: 2,
      milestonesDetected: 1,
      rateLimited: false,
    });
    expect(prisma.activityDay.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.activityDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_date: {
            userId: 'u-1',
            date: new Date('2026-12-01T00:00:00.000Z'),
          },
        },
        update: { commits: { increment: 2 } },
      }),
    );
    expect(detectAndSuggestMilestonesForPush).toHaveBeenCalledWith({
      userId: 'u-1',
      userProjectId: 'up-1',
      repoFullName: 'octo/app',
      commitSha: 'sha-2',
    });
    expect(prisma.githubRepoCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          commitsEtag: '"etag-1"',
          lastCommitSha: 'sha-2',
        }),
      }),
    );
  });

  it('skips within configured N-minute interval and changes nothing on 304 or zero new commits', async () => {
    const now = new Date('2026-12-01T15:00:00Z');

    // Within 15-min interval (5 mins ago) -> skipped without calling GitHub API
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      {
        repoFullName: 'octo/app',
        commitsEtag: '"etag-1"',
        lastCommitSha: 'sha-2',
        lastCommitPolledAt: new Date('2026-12-01T14:55:00Z'),
      },
    ] as never);

    const skipped = await pollUserLinkedRepoCommits('u-1', { now });
    expect(skipped.skippedByInterval).toBe(true);
    expect(listCommitsMock).not.toHaveBeenCalled();

    // Past interval (20 mins ago) + 304 Not Modified -> updates lastCommitPolledAt only, no ActivityDay change
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      {
        repoFullName: 'octo/app',
        commitsEtag: '"etag-1"',
        lastCommitSha: 'sha-2',
        lastCommitPolledAt: new Date('2026-12-01T14:40:00Z'),
      },
    ] as never);
    vi.mocked(prisma.githubRepoCache.updateMany).mockResolvedValueOnce({ count: 1 } as never);
    listCommitsMock.mockRejectedValueOnce({ status: 304 });

    const notModified = await pollUserLinkedRepoCommits('u-1', { now });
    expect(notModified).toMatchObject({
      polledRepos: 1,
      newCommits: 0,
      rateLimited: false,
    });
    expect(listCommitsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { 'If-None-Match': '"etag-1"' },
      }),
    );
    expect(prisma.activityDay.upsert).not.toHaveBeenCalled();
    expect(detectAndSuggestMilestonesForPush).not.toHaveBeenCalled();

    // Past interval + 200 OK containing only already-recorded lastCommitSha -> no new commits
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      {
        repoFullName: 'octo/app',
        commitsEtag: '"etag-1"',
        lastCommitSha: 'sha-2',
        lastCommitPolledAt: new Date('2026-12-01T14:40:00Z'),
      },
    ] as never);
    listCommitsMock.mockResolvedValueOnce({
      headers: { etag: '"etag-2"' },
      data: [{ sha: 'sha-2', commit: { author: { date: '2026-12-01T14:00:00Z' } } }],
    });

    const sameSha = await pollUserLinkedRepoCommits('u-1', { now });
    expect(sameSha.newCommits).toBe(0);
    expect(prisma.activityDay.upsert).not.toHaveBeenCalled();
  });

  it('handles GitHub API rate-limit 403/429 headers gracefully', async () => {
    listCommitsMock.mockRejectedValueOnce({
      status: 403,
      response: {
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': '1796144400',
        },
      },
    });

    const res = await pollUserLinkedRepoCommits('u-1', { force: true });
    expect(res.rateLimited).toBe(true);
    expect(res.resetAt).toBe(new Date(1796144400 * 1000).toISOString());
    expect(prisma.activityDay.upsert).not.toHaveBeenCalled();
  });

  it('buckets commits cleanly across user timezone day boundaries', async () => {
    // 2026-12-01T22:00:00Z is Dec 2 in Asia/Kolkata (+05:30) and Dec 1 in America/Los_Angeles (-08:00)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ timezone: 'Asia/Kolkata' } as never);
    listCommitsMock.mockResolvedValueOnce({
      headers: { etag: '"etag-tz"' },
      data: [
        { sha: 'sha-ist', commit: { author: { date: '2026-12-01T22:00:00Z' } } },
        { sha: 'sha-prev', commit: { author: { date: '2026-12-01T10:00:00Z' } } },
      ],
    });

    const res = await pollUserLinkedRepoCommits('u-1', {
      force: true,
      now: new Date('2026-12-02T00:00:00Z'),
    });

    expect(res.newCommits).toBe(2);
    expect(prisma.activityDay.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.activityDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_date: {
            userId: 'u-1',
            date: new Date('2026-12-02T00:00:00.000Z'),
          },
        },
        update: { commits: { increment: 1 } },
      }),
    );
    expect(prisma.activityDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_date: {
            userId: 'u-1',
            date: new Date('2026-12-01T00:00:00.000Z'),
          },
        },
        update: { commits: { increment: 1 } },
      }),
    );
  });

  it('polls all cached repos with zero linked projects, deduplicates SHAs across forks, filters authors, skips old pushed_at, and keeps milestones scoped to linked repos', async () => {
    const now = new Date('2026-12-01T12:00:00Z');
    vi.mocked(prisma.userProject.findMany).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      { repoFullName: 'octo/repo-a', commitsEtag: null, lastCommitSha: null, lastCommitPolledAt: null },
      { repoFullName: 'octo/repo-b-fork', commitsEtag: null, lastCommitSha: null, lastCommitPolledAt: null },
      { repoFullName: 'octo/ancient-repo', commitsEtag: null, lastCommitSha: null, lastCommitPolledAt: null },
    ] as never);

    listCommitsMock.mockImplementation(async (args: { repo: string; author?: string }) => {
      expect(args.author).toBe('octo');
      if (args.repo === 'repo-a') {
        return {
          headers: { etag: '"e-a"', 'x-ratelimit-remaining': '4000' },
          data: [
            {
              sha: 'shared-sha',
              author: { login: 'octo' },
              commit: { author: { date: '2026-11-30T10:00:00Z' }, message: 'feat: shared' },
            },
            {
              sha: 'other-author-sha',
              author: { login: 'someone-else' },
              commit: { author: { date: '2026-11-30T11:00:00Z' }, message: 'chore: external' },
            },
          ],
        };
      }
      if (args.repo === 'repo-b-fork') {
        return {
          headers: { etag: '"e-b"', 'x-ratelimit-remaining': '3999' },
          data: [
            {
              sha: 'shared-sha',
              author: { login: 'octo' },
              commit: { author: { date: '2026-11-30T10:00:00Z' }, message: 'feat: shared' },
            },
            {
              sha: 'unique-fork-sha',
              author: { login: 'octo' },
              commit: { author: { date: '2026-11-29T10:00:00Z' }, message: 'fix: fork only' },
            },
          ],
        };
      }
      throw new Error(`Unexpected poll for ${args.repo}`);
    });

    const res = await pollUserLinkedRepoCommits('u-1', {
      force: true,
      now,
      pushedAtByRepo: {
        'octo/repo-a': '2026-11-30T10:00:00Z',
        'octo/repo-b-fork': '2026-11-29T10:00:00Z',
        'octo/ancient-repo': '2025-01-01T00:00:00Z',
      },
    });

    expect(res.polledRepos).toBe(2);
    expect(res.newCommits).toBe(2); // shared-sha counted once + unique-fork-sha; other-author ignored
    expect(res.milestonesDetected).toBe(0);
    expect(detectAndSuggestMilestonesForPush).not.toHaveBeenCalled();
    expect(prisma.activityDay.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.activityDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_date: { userId: 'u-1', date: new Date('2026-11-30T00:00:00.000Z') } },
        update: { commits: { increment: 1 } },
      }),
    );
  });

  it('includes the 90th lookback boundary day cleanly at midnight across timezones', async () => {
    const now = new Date('2026-12-03T19:00:00Z'); // Dec 4 in Asia/Kolkata (+05:30), Dec 3 in America/Los_Angeles (-08:00)
    const istStart = getActivityWindowStartUtc(90, 'Asia/Kolkata', now);
    const laStart = getActivityWindowStartUtc(90, 'America/Los_Angeles', now);
    expect(istStart.toISOString()).toBe('2026-09-06T00:00:00.000Z');
    expect(laStart.toISOString()).toBe('2026-09-05T00:00:00.000Z');

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ timezone: 'Asia/Kolkata' } as never);
    listCommitsMock.mockResolvedValueOnce({
      headers: { etag: '"e-bound"' },
      data: [
        {
          sha: 'boundary-sha',
          commit: { author: { date: '2026-09-05T19:00:00Z' } }, // 2026-09-06 00:30 IST (90th boundary day!)
        },
        {
          sha: 'too-old-sha',
          commit: { author: { date: '2026-09-05T18:00:00Z' } }, // 2026-09-05 23:30 IST (outside 90d!)
        },
      ],
    });

    const res = await pollUserLinkedRepoCommits('u-1', { force: true, now });
    expect(res.newCommits).toBe(1);
    expect(prisma.activityDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_date: { userId: 'u-1', date: new Date('2026-09-06T00:00:00.000Z') } },
      }),
    );
  });

  it('stops cleanly when x-ratelimit-remaining drops below threshold and resumes remaining repos next run', async () => {
    const now = new Date('2026-12-01T12:00:00Z');
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(
      getAppConfigRows().map((r) =>
        r.key === 'githubLimits'
          ? {
              ...r,
              value: {
                ...(r.value as Record<string, unknown>),
                maxConcurrency: 1,
                minRateLimitRemaining: 50,
              },
            }
          : r,
      ) as never,
    );
    invalidateConfigCache();
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      { repoFullName: 'octo/repo-1', commitsEtag: null, lastCommitSha: null, lastCommitPolledAt: null },
      { repoFullName: 'octo/repo-2', commitsEtag: null, lastCommitSha: null, lastCommitPolledAt: null },
    ] as never);

    listCommitsMock.mockResolvedValueOnce({
      headers: { etag: '"e-1"', 'x-ratelimit-remaining': '40', 'x-ratelimit-reset': '1796144400' },
      data: [{ sha: 'sha-r1', commit: { author: { date: '2026-12-01T10:00:00Z' } } }],
    });

    const firstRun = await pollUserLinkedRepoCommits('u-1', { now });
    expect(firstRun.rateLimited).toBe(true);
    expect(firstRun.polledRepos).toBe(1);
    expect(firstRun.newCommits).toBe(1);
    expect(firstRun.rateLimitRemaining).toBe(40);
    expect(listCommitsMock).toHaveBeenCalledTimes(1);

    // Second run with repo-1 already polled and repo-2 still unpolled resumes only repo-2
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      { repoFullName: 'octo/repo-1', commitsEtag: '"e-1"', lastCommitSha: 'sha-r1', lastCommitPolledAt: now },
      { repoFullName: 'octo/repo-2', commitsEtag: null, lastCommitSha: null, lastCommitPolledAt: null },
    ] as never);
    listCommitsMock.mockResolvedValueOnce({
      headers: { etag: '"e-2"', 'x-ratelimit-remaining': '4999' },
      data: [{ sha: 'sha-r2', commit: { author: { date: '2026-12-01T11:00:00Z' } } }],
    });

    const resumeRun = await pollUserLinkedRepoCommits('u-1', {
      now: new Date(now.getTime() + 60_000),
    });
    expect(resumeRun.rateLimited).toBe(false);
    expect(resumeRun.polledRepos).toBe(1);
    expect(resumeRun.newCommits).toBe(1);
    expect(listCommitsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ repo: 'repo-2' }),
    );
  });
});
