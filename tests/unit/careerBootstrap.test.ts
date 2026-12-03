import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCareerBootstrapAction } from '@/app/actions/roleActions';
import { NoValidDreamRoleError } from '@/lib/readiness/pure';
import { getAuthenticatedDbUser } from '@/lib/auth/serverUser';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { getLearningPathForUser } from '@/lib/learning';
import { listActiveRoles } from '@/lib/roles';
import { listActiveSkillCatalogRows } from '@/lib/skills/catalog';
import { listFormattedUserSkills } from '@/lib/skills/userSkills';
import { prisma } from '@/lib/prisma';

vi.mock('@/lib/auth/serverUser', () => ({
  getAuthenticatedDbUser: vi.fn(),
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn(),
  projectImpact: vi.fn(),
}));

vi.mock('@/lib/learning', () => ({
  getLearningPathForUser: vi.fn(),
}));

vi.mock('@/lib/roles', () => ({
  listActiveRoles: vi.fn(),
  resolveRoleBySlugOrId: vi.fn(),
}));

vi.mock('@/lib/skills/catalog', () => ({
  listActiveSkillCatalogRows: vi.fn(),
}));

vi.mock('@/lib/skills/userSkills', () => ({
  listFormattedUserSkills: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    userRoadmap: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
  },
}));

describe('getCareerBootstrapAction regression & partial-failure guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads real account shape (target role, multiple verified skills, ready roadmap) via syncIfMissing=true', async () => {
    vi.mocked(getAuthenticatedDbUser).mockResolvedValue({
      id: 'user-real-1',
      authId: 'auth-real-1',
      targetRoleId: 'role-frontend',
      timezone: 'Asia/Calcutta',
      onboardingCompleted: true,
      deletedAt: null,
    });

    vi.mocked(computeAndSaveReadiness).mockResolvedValue({
      roleId: 'role-frontend',
      roleSlug: 'frontend',
      roleName: 'Frontend Developer',
      readiness: { total: 26, skillsScore: 42, projectsScore: 15, consistencyScore: 10 },
      gap: {
        have: [{ skillId: 'sk-ts', slug: 'typescript', name: 'TypeScript', weight: 10, isCore: true, confidence: 0.9 }],
        weak: [{ skillId: 'sk-css', slug: 'css', name: 'CSS', weight: 6, isCore: false, confidence: 0.45 }],
        missing: [{ skillId: 'sk-next', slug: 'nextjs', name: 'Next.js', weight: 12, isCore: true, confidence: 0 }],
      },
      currentStreak: 2,
      longestStreak: 5,
    });

    vi.mocked(getLearningPathForUser).mockResolvedValue({
      roleSlug: 'frontend',
      roleName: 'Frontend Developer',
      items: [
        {
          skillId: 'sk-next',
          slug: 'nextjs',
          name: 'Next.js',
          weight: 12,
          isCore: true,
          gapStatus: 'MISSING',
          confidence: 0,
          videos: [],
          statusMessage: 'no videos yet',
          queuedForFetch: true,
        },
      ],
    });

    vi.mocked(listActiveRoles).mockResolvedValue([
      {
        id: 'role-frontend',
        slug: 'frontend',
        name: 'Frontend Developer',
        description: null,
        _count: { skills: 10, templates: 9 },
      },
    ]);

    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue({
      id: 'rm-1',
      status: 'READY',
    } as never);

    vi.mocked(listActiveSkillCatalogRows).mockResolvedValue([
      { id: 'sk-ts', slug: 'typescript', name: 'TypeScript', category: null, aliases: [] },
    ]);

    vi.mocked(listFormattedUserSkills).mockResolvedValue([
      {
        skillId: 'sk-ts',
        slug: 'typescript',
        name: 'TypeScript',
        category: 'Languages',
        source: 'GITHUB',
        confidence: 0.9,
        needsConfirmation: false,
        dismissed: false,
        evidence: [],
        evidenceSummary: 'github repo match',
      },
    ]);

    const res = await getCareerBootstrapAction();

    expect(getAuthenticatedDbUser).toHaveBeenCalledWith({ syncIfMissing: true });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(res.assessment?.readiness.total).toBe(26);
    expect(res.learningPath?.items).toHaveLength(1);
    expect(res.roadmap).toEqual({ status: 'READY' });
    expect(res.catalogSkills).toEqual([
      { id: 'sk-ts', slug: 'typescript', name: 'TypeScript', category: 'Core' },
    ]);
    expect(res.userSkills).toHaveLength(1);
    expect(res.sectionErrors).toEqual({});
  });

  it('handles brand-new empty account (no dream role, no skills, no repo, no resume, no roadmap)', async () => {
    vi.mocked(getAuthenticatedDbUser).mockResolvedValue({
      id: 'user-empty-1',
      authId: 'auth-empty-1',
      targetRoleId: null,
      timezone: 'UTC',
      onboardingCompleted: false,
      deletedAt: null,
    });

    vi.mocked(computeAndSaveReadiness).mockResolvedValue({
      roleId: 'role-default',
      roleSlug: 'backend',
      roleName: 'Backend Developer',
      readiness: { total: 0, skillsScore: 0, projectsScore: 0, consistencyScore: 0 },
      gap: { have: [], weak: [], missing: [] },
      currentStreak: 0,
      longestStreak: 0,
    });

    vi.mocked(getLearningPathForUser).mockResolvedValue({
      roleSlug: 'backend',
      roleName: 'Backend Developer',
      items: [],
    });

    vi.mocked(listActiveRoles).mockResolvedValue([
      {
        id: 'role-default',
        slug: 'backend',
        name: 'Backend Developer',
        description: null,
        _count: { skills: 0, templates: 0 },
      },
    ]);
    vi.mocked(listActiveSkillCatalogRows).mockResolvedValue([]);
    vi.mocked(listFormattedUserSkills).mockResolvedValue([]);

    const res = await getCareerBootstrapAction();

    expect(prisma.userRoadmap.findUnique).not.toHaveBeenCalled();
    expect(res.assessment?.readiness.total).toBe(0);
    expect(res.learningPath?.items).toEqual([]);
    expect(res.roadmap).toBeNull();
    expect(res.userSkills).toEqual([]);
    expect(res.sectionErrors).toEqual({});
  });

  it('isolates learning path rejection without failing the career bootstrap response', async () => {
    vi.mocked(getAuthenticatedDbUser).mockResolvedValue({
      id: 'user-partial-1',
      authId: 'auth-partial-1',
      targetRoleId: 'role-1',
      timezone: 'UTC',
      onboardingCompleted: true,
      deletedAt: null,
    });

    vi.mocked(computeAndSaveReadiness).mockResolvedValue({
      roleId: 'role-1',
      roleSlug: 'backend',
      roleName: 'Backend Developer',
      readiness: { total: 45, skillsScore: 60, projectsScore: 30, consistencyScore: 20 },
      gap: { have: [], weak: [], missing: [] },
      currentStreak: 1,
      longestStreak: 2,
    });

    vi.mocked(getLearningPathForUser).mockRejectedValue(new Error('DB connection hiccup'));
    vi.mocked(listActiveRoles).mockResolvedValue([
      {
        id: 'role-1',
        slug: 'backend',
        name: 'Backend Developer',
        description: null,
        _count: { skills: 5, templates: 3 },
      },
    ]);
    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue({ id: 'rm-1', status: 'READY' } as never);
    vi.mocked(listActiveSkillCatalogRows).mockResolvedValue([]);
    vi.mocked(listFormattedUserSkills).mockResolvedValue([]);

    const res = await getCareerBootstrapAction();

    expect(res.assessment?.readiness.total).toBe(45);
    expect(res.learningPath).toBeNull();
    expect(res.roles).toHaveLength(1);
    expect(res.roadmap).toEqual({ status: 'READY' });
    expect(res.sectionErrors).toEqual({
      learningPath: 'Unable to load learning path right now.',
    });
  });

  it('isolates readiness calculation failure while still returning roles, catalog, and skills', async () => {
    vi.mocked(getAuthenticatedDbUser).mockResolvedValue({
      id: 'user-readiness-fail',
      authId: 'auth-readiness-fail',
      targetRoleId: null,
      timezone: 'UTC',
      onboardingCompleted: false,
      deletedAt: null,
    });

    vi.mocked(computeAndSaveReadiness).mockRejectedValue(
      new Error('No active role configured in database.'),
    );
    vi.mocked(listActiveRoles).mockResolvedValue([]);
    vi.mocked(listActiveSkillCatalogRows).mockResolvedValue([
      { id: 'sk-1', slug: 'git', name: 'Git', category: 'Tools', aliases: [] },
    ]);
    vi.mocked(listFormattedUserSkills).mockResolvedValue([]);

    const res = await getCareerBootstrapAction();

    expect(getLearningPathForUser).not.toHaveBeenCalled();
    expect(res.assessment).toBeNull();
    expect(res.learningPath).toBeNull();
    expect(res.catalogSkills).toHaveLength(1);
    expect(res.sectionErrors.assessment).toBe('Unable to calculate readiness right now.');
    expect(res.sectionErrors.learningPath).toBe('Unable to load learning path right now.');
  });

  it('returns noValidDreamRole state cleanly when user dream role is missing or stale', async () => {
    vi.mocked(getAuthenticatedDbUser).mockResolvedValue({
      id: 'user-stale-role',
      authId: 'auth-stale-role',
      targetRoleId: 'stale-role-id',
      timezone: 'UTC',
      onboardingCompleted: true,
      deletedAt: null,
    });

    vi.mocked(computeAndSaveReadiness).mockRejectedValue(new NoValidDreamRoleError());
    vi.mocked(listActiveRoles).mockResolvedValue([
      {
        id: 'role-backend',
        slug: 'backend',
        name: 'Backend Developer',
        description: null,
        _count: { skills: 10, templates: 9 },
      },
    ]);
    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue(null);
    vi.mocked(listActiveSkillCatalogRows).mockResolvedValue([]);
    vi.mocked(listFormattedUserSkills).mockResolvedValue([]);

    const res = await getCareerBootstrapAction();

    expect(getLearningPathForUser).not.toHaveBeenCalled();
    expect(res.noValidDreamRole).toBe(true);
    expect(res.assessment).toBeNull();
    expect(res.learningPath).toBeNull();
    expect(res.roles).toHaveLength(1);
    expect(res.sectionErrors).toEqual({});
  });
});
