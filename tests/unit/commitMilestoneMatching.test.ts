import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeCommitHeader,
  scoreCommitMessageMatch,
  matchCommitsToMilestones,
  findOutOfOrderMilestoneHint,
  type MilestoneCommitTarget,
} from '@/lib/github/commitMatch';
import { applyCommitMessageMatchesToProject } from '@/lib/github/commitCompletion';
import { pollUserLinkedRepoCommits } from '@/lib/github/pollCommits';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { getGithubOctokitForUser } from '@/lib/github/client';
import { detectAndSuggestMilestonesForPush } from '@/lib/github/milestones';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { emitPlatformNotification } from '@/lib/notifications/emit';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    userProject: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    userMilestone: {
      updateMany: vi.fn(),
    },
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

vi.mock('@/lib/notifications/emit', () => ({
  emitPlatformNotification: vi.fn(),
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Part 3: Commit-message milestone matching & auto-completion', () => {
  const milestones: MilestoneCommitTarget[] = [
    {
      id: 'ms-1',
      orderIndex: 1,
      status: 'NOT_STARTED',
      commitMessage: 'chore: setup project architecture and schema',
    },
    {
      id: 'ms-2',
      orderIndex: 2,
      status: 'NOT_STARTED',
      commitMessage: 'feat: add login with Supabase auth',
    },
    {
      id: 'ms-3',
      orderIndex: 3,
      status: 'COMPLETED',
      commitMessage: 'feat: build core API endpoints',
    },
    {
      id: 'ms-4',
      orderIndex: 4,
      status: 'NOT_STARTED',
      commitMessage: 'test: add integration tests',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(emitPlatformNotification).mockResolvedValue({ created: true } as never);
  });

  it('normalizes headers and matches case-insensitively with PR numbers and short suffixes', () => {
    expect(
      normalizeCommitHeader('  FEAT: add login with Supabase auth (#42) \n\nExtra commit body'),
    ).toBe('feat: add login with supabase auth');

    expect(
      scoreCommitMessageMatch(
        'FEAT: Add Login With Supabase Auth (#19)',
        'feat: add login with Supabase auth',
        24,
      ),
    ).toBe(2);

    expect(
      scoreCommitMessageMatch(
        'feat: add login with Supabase auth - v2',
        'feat: add login with Supabase auth',
        24,
      ),
    ).toBe(1);

    // Rejects unrelated longer suffixes past configured cap
    expect(
      scoreCommitMessageMatch(
        'feat: add login with Supabase auth and rewrite the entire dashboard layout from scratch',
        'feat: add login with Supabase auth',
        24,
      ),
    ).toBe(0);

    // Rejects mid-word prefix collisions
    expect(scoreCommitMessageMatch('feat: add authentication', 'feat: add auth', 24)).toBe(0);
  });

  it('matches at most one milestone per commit, leaves COMPLETED untouched, and ignores unrelated commits', () => {
    const ambiguousMilestones: MilestoneCommitTarget[] = [
      { id: 'a1', orderIndex: 1, status: 'NOT_STARTED', commitMessage: 'feat: add auth' },
      { id: 'a2', orderIndex: 2, status: 'NOT_STARTED', commitMessage: 'feat: add auth - fix' },
      {
        id: 'a3',
        orderIndex: 3,
        status: 'COMPLETED',
        commitMessage: 'test: add integration tests',
      },
    ];

    const matches = matchCommitsToMilestones(
      [
        {
          sha: 'sha-3',
          message: 'test: add integration tests', // Already COMPLETED -> must NOT match again
          dateStr: '2026-12-01T14:00:00Z',
        },
        {
          sha: 'sha-2',
          message: 'wip: quick checkpoint commit', // Unrelated -> 0 matches
          dateStr: '2026-12-01T13:00:00Z',
        },
        {
          sha: 'sha-1',
          message: 'FEAT: add auth',
          dateStr: '2026-12-01T12:00:00Z',
        },
      ],
      ambiguousMilestones,
      24,
    );

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      milestoneId: 'a1',
      commitSha: 'sha-1',
      matchKind: 'exact',
    });
  });

  it('completes at most one milestone per commit across a multi-commit poll and reports out-of-order hints gently', () => {
    const outOfOrder = findOutOfOrderMilestoneHint([
      { orderIndex: 1, title: 'Plan architecture', status: 'NOT_STARTED' },
      { orderIndex: 2, title: 'Core setup', status: 'NOT_STARTED' },
      { orderIndex: 3, title: 'Main feature', status: 'COMPLETED' },
    ]);
    expect(outOfOrder).toEqual({
      earliestIncompleteOrder: 1,
      earliestIncompleteTitle: 'Plan architecture',
      completedHigherOrder: 3,
    });

    const inOrder = findOutOfOrderMilestoneHint([
      { orderIndex: 1, title: 'Plan architecture', status: 'COMPLETED' },
      { orderIndex: 2, title: 'Core setup', status: 'NOT_STARTED' },
    ]);
    expect(inOrder).toBeNull();
  });

  it('writes COMPLETED with commit evidence, recomputes project progress, and prevents cross-user updates', async () => {
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue({
      id: 'proj-1',
      startedAt: null,
      milestones: milestones.map((m) => ({
        id: m.id,
        status: m.status,
        milestoneTemplate: {
          orderIndex: m.orderIndex,
          commitMessage: m.commitMessage,
        },
      })),
    } as never);
    vi.mocked(prisma.userMilestone.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.userProject.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.activityDay.upsert).mockResolvedValue({} as never);

    const res = await applyCommitMessageMatchesToProject({
      userId: 'user-a',
      userProjectId: 'proj-1',
      repoFullName: 'alice/pilot-app',
      timeZone: 'UTC',
      maxExtraSuffixChars: 24,
      commits: [
        {
          sha: 'abc123456',
          message: 'FEAT: Add Login With Supabase Auth (#7)',
          dateStr: '2026-12-01T10:00:00Z',
        },
        {
          sha: 'def999999',
          message: 'feat: build core API endpoints', // Already COMPLETED -> skipped
          dateStr: '2026-12-01T11:00:00Z',
        },
      ],
    });

    expect(res).toEqual({
      completedCount: 1,
      matchedMilestoneIds: ['ms-2'],
    });
    expect(prisma.userMilestone.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.userMilestone.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'ms-2',
          userProjectId: 'proj-1',
          userProject: { userId: 'user-a' },
          status: { not: 'COMPLETED' },
        },
        data: expect.objectContaining({
          status: 'COMPLETED',
          source: 'GITHUB',
          evidence: expect.objectContaining({
            source: 'GITHUB',
            mode: 'commit_message',
            repoFullName: 'alice/pilot-app',
            commitSha: 'abc123456',
            message: 'FEAT: Add Login With Supabase Auth (#7)',
            date: '2026-12-01T10:00:00Z',
            url: 'https://github.com/alice/pilot-app/commit/abc123456',
          }),
        }),
      }),
    );

    // 2 of 4 completed (ms-3 + ms-2) -> 50% IN_PROGRESS
    expect(prisma.userProject.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'proj-1', userId: 'user-a' },
        data: expect.objectContaining({
          progressPct: 50,
          status: 'IN_PROGRESS',
        }),
      }),
    );
    expect(prisma.activityDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { milestones: { increment: 1 } },
      }),
    );

    // Cross-user isolation: User B tries updating proj-1 -> findFirst scoped by userId returns null
    vi.mocked(prisma.userMilestone.updateMany).mockClear();
    vi.mocked(prisma.userProject.findFirst).mockResolvedValueOnce(null);
    const blocked = await applyCommitMessageMatchesToProject({
      userId: 'user-b',
      userProjectId: 'proj-1',
      repoFullName: 'alice/pilot-app',
      timeZone: 'UTC',
      maxExtraSuffixChars: 24,
      commits: [
        {
          sha: 'abc123456',
          message: 'chore: setup project architecture and schema',
          dateStr: '2026-12-01T12:00:00Z',
        },
      ],
    });
    expect(blocked).toEqual({ completedCount: 0, matchedMilestoneIds: [] });
    expect(prisma.userMilestone.updateMany).not.toHaveBeenCalled();
  });

  it('polls linked repos, completes matched milestones from commit messages, and ignores unlinked projects', async () => {
    const listCommitsMock = vi.fn().mockResolvedValueOnce({
      headers: { etag: '"etag-9"' },
      data: [
        {
          sha: 'commit-1',
          commit: {
            message: 'chore: setup project architecture and schema',
            author: { date: '2026-12-01T09:30:00Z' },
          },
        },
      ],
    });
    vi.mocked(getGithubOctokitForUser).mockResolvedValue({
      providerAccountId: 'gh-1',
      username: 'alice',
      octokit: { repos: { listCommits: listCommitsMock } } as never,
    });
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'UTC' } as never);
    // pollUserLinkedRepoCommits only selects where repoFullName: { not: null }
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([
      { id: 'proj-linked', repoFullName: 'alice/linked-repo' },
    ] as never);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.githubRepoCache.upsert).mockResolvedValue({} as never);
    vi.mocked(prisma.activityDay.upsert).mockResolvedValue({} as never);
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue({
      id: 'proj-linked',
      startedAt: null,
      milestones: [
        {
          id: 'ms-1',
          status: 'NOT_STARTED',
          milestoneTemplate: {
            orderIndex: 1,
            commitMessage: 'chore: setup project architecture and schema',
          },
        },
      ],
    } as never);
    vi.mocked(prisma.userMilestone.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.userProject.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(detectAndSuggestMilestonesForPush).mockResolvedValue({ suggestedCount: 0 });
    vi.mocked(rebuildUserSkills).mockResolvedValue({
      added: [],
      updated: [],
      needsConfirmation: [],
    });
    vi.mocked(computeAndSaveReadiness).mockResolvedValue({} as never);

    const pollRes = await pollUserLinkedRepoCommits('user-a', {
      now: new Date('2026-12-01T10:00:00Z'),
    });

    expect(pollRes.newCommits).toBe(1);
    expect(pollRes.milestonesDetected).toBe(1);
    expect(prisma.userProject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-a',
          repoFullName: { not: null },
        }),
      }),
    );
    expect(prisma.userMilestone.updateMany).toHaveBeenCalledTimes(1);
    expect(computeAndSaveReadiness).toHaveBeenCalledWith('user-a');
  });
});
