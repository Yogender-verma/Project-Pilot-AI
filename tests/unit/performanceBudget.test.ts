import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { invalidateConfigCache } from '@/lib/config';
import { prisma } from '@/lib/prisma';
import { computeProjectImpactsBatch } from '@/lib/readiness';
import { getDashboardOverviewAction } from '@/app/actions/dashboardActions';
import { getCurrentUserShellAction } from '@/app/actions/userActions';
import { getNotifications } from '@/app/actions/notificationActions';
import { getUserProjectDetailsAction } from '@/app/actions/roadmapActions';
import { GET as getMentorSessionsRoute } from '@/app/api/chat/route';
import { getSupabaseUser } from '@/lib/supabase/server';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';
import { pollUserLinkedRepoCommits } from '@/lib/github';
import { extractFromGithub } from '@/lib/skills/extractors';
import { buildSkillAliasCatalog, matchSkills } from '@/lib/skills/match';
import { computeSkillGap, computeSkillsScore } from '@/lib/readiness/pure';
import { matchCommitsToMilestones } from '@/lib/github/commitMatch';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    role: { findUnique: vi.fn(), findFirst: vi.fn() },
    activityDay: { findMany: vi.fn() },
    readinessSnapshot: { findFirst: vi.fn(), create: vi.fn() },
    projectTemplateSkill: { findMany: vi.fn() },
    youtubeLink: { findMany: vi.fn() },
    userProject: { findFirst: vi.fn() },
    connectedAccount: { findUnique: vi.fn() },
    githubRepoCache: { findMany: vi.fn() },
    userSkill: { findMany: vi.fn() },
    notification: { findMany: vi.fn() },
    aiSession: { findMany: vi.fn() },
    aiMessage: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
}));

vi.mock('@/lib/github', () => ({
  pollUserLinkedRepoCommits: vi.fn().mockResolvedValue({ polledRepos: 0 }),
}));

function loadConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Part 1: Performance budget & N+1 regression guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(loadConfigRows() as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { current_streak: 3, longest_streak: 5 },
    ] as never);
    vi.mocked(prisma.activityDay.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.readinessSnapshot.findFirst).mockResolvedValue({ total: 20 } as never);
    vi.mocked(prisma.youtubeLink.findMany).mockResolvedValue([] as never);
  });

  it('batches 9 template impact calculations into a single projectTemplateSkill query (no N+1)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-1',
      targetRoleId: 'r-1',
      timezone: 'UTC',
      userSkills: [],
      userProjects: [],
    } as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValue({
      id: 'r-1',
      slug: 'backend',
      name: 'Backend',
      skills: [
        { skillId: 'sk-1', weight: 10, isCore: true, skill: { id: 'sk-1', slug: 'node', name: 'Node' } },
      ],
      templates: Array.from({ length: 9 }, (_, i) => ({ id: `t-${i}`, readinessImpact: 4 })),
    } as never);
    vi.mocked(prisma.projectTemplateSkill.findMany).mockResolvedValue(
      Array.from({ length: 9 }, (_, i) => ({
        projectTemplateId: `t-${i}`,
        skillId: 'sk-1',
      })) as never,
    );

    const templateIds = Array.from({ length: 9 }, (_, i) => `t-${i}`);
    const impacts = await computeProjectImpactsBatch(templateIds, 'u-1');

    expect(Object.keys(impacts)).toHaveLength(9);
    expect(prisma.projectTemplateSkill.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.role.findUnique).toHaveBeenCalledTimes(1);
    expect(impacts['t-0']).toBeGreaterThan(0);
  });

  it('keeps dashboard overview within strict auth/query budget and does not block on GitHub polling', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-1', email: 'u@example.com' } as never);

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-1',
      fullName: 'User One',
      username: 'userone',
      email: 'u@example.com',
      imageUrl: null,
      dreamRole: 'Backend',
      targetRoleId: 'r-1',
      weeklyHours: 10,
      githubUrl: null,
      linkedinUrl: null,
      linkedinText: null,
      timezone: 'UTC',
      onboardingCompleted: true,
      portfolioPublic: false,
      deletedAt: null,
      connectedAccounts: [{ username: 'octo' }],
      resumeProfile: null,
      githubRepoCache: [],
      readinessSnapshots: [],
      userRoadmaps: [],
      userSkills: [],
      userProjects: [],
    } as never);

    vi.mocked(prisma.role.findFirst).mockResolvedValue({
      id: 'r-1',
      slug: 'backend',
      name: 'Backend',
      description: null,
    } as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValue({
      id: 'r-1',
      slug: 'backend',
      name: 'Backend',
      skills: [
        { skillId: 'sk-1', weight: 10, isCore: true, skill: { id: 'sk-1', slug: 'node', name: 'Node' } },
      ],
      templates: [{ id: 't-1', readinessImpact: 5 }],
    } as never);
    vi.mocked(prisma.readinessSnapshot.create).mockResolvedValue({} as never);

    // Simulate slow GitHub polling so we assert overview does NOT wait for it
    let resolvePoll!: () => void;
    vi.mocked(pollUserLinkedRepoCommits).mockImplementation(
      () => new Promise((res) => { resolvePoll = () => res({} as never); }) as never,
    );

    const overview = await getDashboardOverviewAction();
    expect(overview.shell.id).toBe('u-1');
    expect(getSupabaseUser).toHaveBeenCalledTimes(1);
    // Budget: at most 2 user queries + 1 activity query + 1 youtube query (vs 108 previously)
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.activityDay.findMany).toHaveBeenCalledTimes(1);
    resolvePoll?.();
  });

  it('provides route-level loading.tsx skeletons for every slow dashboard and onboarding route', () => {
    const requiredSkeletons = [
      'app/dashboard/loading.tsx',
      'app/dashboard/projects/loading.tsx',
      'app/dashboard/roadmaps/loading.tsx',
      'app/dashboard/settings/loading.tsx',
      'app/dashboard/projects/[id]/loading.tsx',
      'app/onboarding/loading.tsx',
    ];
    for (const rel of requiredSkeletons) {
      expect(fs.existsSync(path.join(process.cwd(), rel))).toBe(true);
    }
  });

  it('keeps initial getUserProjectDetailsAction within query budget and omits eager theory/skill resource queries', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-1', email: 'u@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-1',
      targetRoleId: 'r-1',
      timezone: 'UTC',
    } as never);
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue({
      id: 'up-1',
      status: 'NOT_STARTED',
      progressPct: 0,
      rank: 1,
      whyForYou: null,
      repoFullName: null,
      startedAt: null,
      completedAt: null,
      roadmap: { id: 'rm-1', roleId: 'r-1', role: { slug: 'backend', name: 'Backend' } },
      template: {
        id: 't-1',
        level: 'EASY',
        orderIndex: 1,
        title: 'API Server',
        summary: 'Summary',
        guide: 'Guide',
        estimatedHours: 10,
        readinessImpact: 8,
        skills: [],
        links: [],
      },
      milestones: [],
    } as never);
    vi.mocked(prisma.connectedAccount.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValue([] as never);

    const res = await getUserProjectDetailsAction('up-1');
    expect(res.success).toBe(true);
    expect(prisma.userProject.findFirst).toHaveBeenCalledTimes(1);
    const selectArg = vi.mocked(prisma.userProject.findFirst).mock.calls[0]?.[0];
    const templateInclude = selectArg?.include?.template as
      | { select?: Record<string, unknown> }
      | undefined;
    // Initial load must NOT select heavy theory JSON blob or userSkill gaps upfront
    expect(templateInclude?.select).not.toHaveProperty('theory');
    expect(prisma.userSkill.findMany).not.toHaveBeenCalled();
    expect(prisma.youtubeLink.findMany).not.toHaveBeenCalled();
  });

  it('loads mentor sidebar chat list in one query (titles & dates only) with zero message queries', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({
      id: 'auth-1',
      email: 'u@example.com',
      last_sign_in_at: '2026-12-02T09:00:00Z',
    } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u-1' } as never);
    vi.mocked(prisma.aiSession.findMany).mockResolvedValue([
      {
        id: 'sess-1',
        title: 'How do I index SQL joins?',
        createdAt: new Date('2026-12-02T09:00:00Z'),
        updatedAt: new Date('2026-12-02T09:05:00Z'),
      },
    ] as never);

    const res = await getMentorSessionsRoute();
    expect(res.status).toBe(200);
    const json = (await res.json()) as { sessions: unknown[]; loginEpoch: string };
    expect(json.sessions).toHaveLength(1);
    expect(json.loginEpoch).toBeTruthy();

    expect(prisma.aiSession.findMany).toHaveBeenCalledTimes(1);
    const findArg = vi.mocked(prisma.aiSession.findMany).mock.calls[0]?.[0];
    expect(findArg?.select).toEqual({
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
    });
    expect(prisma.aiMessage.findMany).not.toHaveBeenCalled();
  });

  it('keeps login-to-dashboard SSR flow (sync + shell + notifications + overview) within DB query budget', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({
      id: 'auth-1',
      email: 'u@example.com',
      user_metadata: { full_name: 'User One' },
    } as never);

    const mockUserPayload = {
      id: 'u-1',
      authId: 'auth-1',
      fullName: 'User One',
      username: 'userone',
      email: 'u@example.com',
      imageUrl: null,
      dreamRole: 'Backend',
      targetRoleId: 'r-1',
      weeklyHours: 10,
      githubUrl: null,
      linkedinUrl: null,
      linkedinText: null,
      portfolioUrl: null,
      timezone: 'UTC',
      onboardingCompleted: true,
      portfolioPublic: false,
      deletedAt: null,
      connectedAccounts: [{ username: 'octo' }],
      resumeProfile: null,
      githubRepoCache: [],
      readinessSnapshots: [],
      userRoadmaps: [],
      userSkills: [],
      userProjects: [],
    };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUserPayload as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValue({
      id: 'r-1',
      slug: 'backend',
      name: 'Backend',
      skills: [{ skillId: 'sk-1', weight: 10, isCore: true, skill: { id: 'sk-1', slug: 'node', name: 'Node' } }],
      templates: [{ id: 't-1', readinessImpact: 5 }],
    } as never);
    vi.mocked(prisma.role.findFirst).mockResolvedValue({
      id: 'r-1',
      slug: 'backend',
      name: 'Backend',
      description: null,
    } as never);
    vi.mocked(prisma.notification.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.readinessSnapshot.create).mockResolvedValue({} as never);

    // 1. Returning login callback sync avoids unnecessary prisma.user.update
    await syncSupabaseUser({
      id: 'auth-1',
      email: 'u@example.com',
      user_metadata: { full_name: 'User One' },
    } as never);
    expect(prisma.user.update).not.toHaveBeenCalled();

    vi.mocked(prisma.user.findUnique).mockClear();

    // 2. Parallel SSR load of DashboardLayout + DashboardPage fits inside <= 10 DB queries
    const [shell, notifRes, overview] = await Promise.all([
      getCurrentUserShellAction(),
      getNotifications({ sync: false }),
      getDashboardOverviewAction(),
    ]);

    expect(shell.id).toBe('u-1');
    expect(notifRes.success).toBe(true);
    expect(overview.shell.id).toBe('u-1');

    const totalDbQueries =
      vi.mocked(prisma.user.findUnique).mock.calls.length +
      vi.mocked(prisma.notification.findMany).mock.calls.length +
      vi.mocked(prisma.activityDay.findMany).mock.calls.length +
      vi.mocked(prisma.youtubeLink.findMany).mock.calls.length;
    expect(totalDbQueries).toBeLessThanOrEqual(10);
  });

  it('keeps linear complexity bounds on synthetic benchmarks (1,000 repos, 20,000 commits, 500 skills)', () => {
    const skills500 = Array.from({ length: 500 }, (_, i) => ({
      id: `sk-${i}`,
      slug: `skill-${i}`,
      name: `Skill ${i}`,
      category: 'Core',
      aliases: [`alias_${i}`, `tool-${i}`],
      contextHints: [],
    }));
    const catalog500 = buildSkillAliasCatalog(skills500);
    const roleSkills500 = skills500.map((s, i) => ({
      skillId: s.id,
      slug: s.slug,
      name: s.name,
      weight: (i % 10) + 1,
      isCore: i % 3 === 0,
    }));

    const tSkills0 = performance.now();
    const matchedResume = matchSkills(
      Array.from({ length: 500 }, (_, i) => `Built production service with skill-${i} and tool-${i}`).join(' '),
      catalog500,
    );
    const userSkillsMap = new Map(
      Array.from(matchedResume.keys()).map((skillId) => [skillId, { confidence: 0.85, dismissed: false }]),
    );
    const gap = computeSkillGap(roleSkills500, userSkillsMap, 0.65);
    const score = computeSkillsScore(roleSkills500, userSkillsMap, 1.5);
    const skillsElapsedMs = performance.now() - tSkills0;
    expect(gap.have.length).toBeGreaterThan(0);
    expect(score).toBeGreaterThan(0);
    expect(skillsElapsedMs).toBeLessThan(1000);

    const repos1000 = Array.from({ length: 1000 }, (_, i) => ({
      fullName: `octo/repo-${i}`,
      languages: { TypeScript: 12000, SQL: 4000 },
      topics: [`skill-${i % 50}`, `tool-${i % 25}`],
      manifests: [{ filename: 'package.json', content: '{"dependencies":{"skill-1":"1.0.0"}}' }],
      pushedAt: '2026-12-01T00:00:00Z',
      sizeKb: 100,
      isFork: false,
      hasUserCommits: true,
    }));
    const tRepos0 = performance.now();
    const extractedRepos = extractFromGithub({
      repos: repos1000,
      catalog: catalog500,
      config: { recencyHalfLifeDays: 180, minRepoSizeKb: 1 },
    });
    const reposElapsedMs = performance.now() - tRepos0;
    expect(extractedRepos.length).toBeGreaterThan(0);
    expect(reposElapsedMs).toBeLessThan(2000);

    const commits20k = Array.from({ length: 20_000 }, (_, i) => ({
      sha: `sha-${i}`,
      message: i === 19_995 ? 'feat: finalize deployment healthcheck' : `chore: routine commit #${i}`,
      dateStr: new Date(Date.UTC(2026, 11, 1, 0, 0, i % 60)).toISOString(),
    }));
    const milestones = [
      { id: 'ms-1', orderIndex: 1, status: 'NOT_STARTED' as const, commitMessage: 'feat: finalize deployment healthcheck' },
      { id: 'ms-2', orderIndex: 2, status: 'NOT_STARTED' as const, commitMessage: 'chore: setup database migrations' },
      { id: 'ms-3', orderIndex: 3, status: 'NOT_STARTED' as const, commitMessage: 'test: add integration assertions' },
      { id: 'ms-4', orderIndex: 4, status: 'NOT_STARTED' as const, commitMessage: 'docs: update deployment runbook' },
      { id: 'ms-5', orderIndex: 5, status: 'NOT_STARTED' as const, commitMessage: 'refactor: optimize query indices' },
    ];
    const tCommits0 = performance.now();
    const matchedCommits = matchCommitsToMilestones(commits20k, milestones, 24);
    const commitsElapsedMs = performance.now() - tCommits0;
    expect(matchedCommits).toHaveLength(1);
    expect(matchedCommits[0].milestoneId).toBe('ms-1');
    expect(commitsElapsedMs).toBeLessThan(1000);
  });
});
