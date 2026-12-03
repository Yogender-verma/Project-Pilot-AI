import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    userRoadmap: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    userProject: { delete: vi.fn(), deleteMany: vi.fn() },
    userMilestone: { delete: vi.fn(), deleteMany: vi.fn() },
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
}));

vi.mock('@/lib/roles', () => ({
  listActiveRoles: vi.fn(),
  resolveRoleBySlugOrId: vi.fn(),
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn(),
  projectImpact: vi.fn(),
}));

vi.mock('@/lib/roadmap', () => ({
  generateRoadmapForUser: vi.fn(),
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: { send: vi.fn() },
}));

vi.mock('@/lib/config', () => ({
  getConfig: vi.fn(),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: vi.fn(),
}));

vi.mock('@/lib/async/background', () => ({
  runInBackground: vi.fn((fn: () => Promise<unknown>) => {
    void fn();
  }),
}));

import { selectTargetRoleAction } from '@/app/actions/roleActions';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { resolveRoleBySlugOrId } from '@/lib/roles';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { generateRoadmapForUser } from '@/lib/roadmap';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';

describe('Part 4: Dream role change in Settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-u1', email: 'u1@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      targetRoleId: 'role-backend',
      dreamRole: 'Backend Developer',
    } as never);
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'user-1' } as never);
    vi.mocked(prisma.userRoadmap.upsert).mockResolvedValue({ id: 'rm-new' } as never);
    vi.mocked(getConfig).mockResolvedValue({
      roleChangeMax: 5,
      roleChangeWindowMs: 600000,
      roleChangeDailyMax: 10,
      roleChangeDailyWindowMs: 86400000,
    } as never);
    vi.mocked(checkDbRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 4,
      resetAt: Date.now() + 60000,
    });
  });

  it('rejects unauthenticated requests and invalid roles without mutating anything', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValueOnce(null);
    await expect(selectTargetRoleAction({ role: 'fullstack' })).rejects.toThrow(/Unauthorized/i);

    vi.mocked(resolveRoleBySlugOrId).mockResolvedValueOnce(null);
    const badRole = await selectTargetRoleAction({ role: 'nonexistent-role' });
    expect(badRole.success).toBe(false);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('switches to a new role, recalculates before/after readiness, generates roadmap without deleting old roadmaps', async () => {
    vi.mocked(resolveRoleBySlugOrId).mockResolvedValue({
      id: 'role-fullstack',
      slug: 'fullstack',
      name: 'Full-Stack Developer',
      description: '',
    });
    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue(null);
    vi.mocked(generateRoadmapForUser).mockResolvedValue({
      roadmapId: 'rm-new',
      roleId: 'role-fullstack',
      createdProjects: 9,
      shortfalls: [],
    } as never);
    vi.mocked(computeAndSaveReadiness)
      .mockResolvedValueOnce({
        roleId: 'role-backend',
        roleSlug: 'backend',
        roleName: 'Backend Developer',
        readiness: { total: 64, skillsScore: 70, projectsScore: 60, consistencyScore: 50 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 2,
        longestStreak: 4,
      })
      .mockResolvedValueOnce({
        roleId: 'role-fullstack',
        roleSlug: 'fullstack',
        roleName: 'Full-Stack Developer',
        readiness: { total: 48, skillsScore: 55, projectsScore: 30, consistencyScore: 50 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 2,
        longestStreak: 4,
      });

    const res = await selectTargetRoleAction({ role: 'fullstack' });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.cached).toBe(false);
      expect(res.beforeReadiness).toBe(64);
      expect(res.afterReadiness).toBe(48);
      expect(res.roadmapStatus).toBe('GENERATING');
    }

    await vi.waitFor(() => {
      expect(generateRoadmapForUser).toHaveBeenCalledWith('user-1', 'role-fullstack');
    });

    // Old roadmaps, projects, and milestones must never be deleted
    expect(prisma.userRoadmap.delete).not.toHaveBeenCalled();
    expect(prisma.userRoadmap.deleteMany).not.toHaveBeenCalled();
    expect(prisma.userProject.deleteMany).not.toHaveBeenCalled();
    expect(prisma.userMilestone.deleteMany).not.toHaveBeenCalled();
  });

  it('switches back instantaneously when an archived READY roadmap already exists without regenerating', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      targetRoleId: 'role-fullstack',
      dreamRole: 'Full-Stack Developer',
    } as never);
    vi.mocked(resolveRoleBySlugOrId).mockResolvedValue({
      id: 'role-backend',
      slug: 'backend',
      name: 'Backend Developer',
      description: '',
    });
    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue({
      id: 'rm-backend',
      status: 'READY',
      projects: [{ id: 'up-1' }],
    } as never);
    vi.mocked(computeAndSaveReadiness)
      .mockResolvedValueOnce({
        roleId: 'role-fullstack',
        roleSlug: 'fullstack',
        roleName: 'Full-Stack Developer',
        readiness: { total: 48, skillsScore: 55, projectsScore: 30, consistencyScore: 50 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 2,
        longestStreak: 4,
      })
      .mockResolvedValueOnce({
        roleId: 'role-backend',
        roleSlug: 'backend',
        roleName: 'Backend Developer',
        readiness: { total: 64, skillsScore: 70, projectsScore: 60, consistencyScore: 50 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 2,
        longestStreak: 4,
      });

    const res = await selectTargetRoleAction({ role: 'backend' });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.cached).toBe(true);
      expect(res.roadmapStatus).toBe('READY');
      expect(res.beforeReadiness).toBe(48);
      expect(res.afterReadiness).toBe(64);
    }

    expect(prisma.userRoadmap.upsert).not.toHaveBeenCalled();
    expect(generateRoadmapForUser).not.toHaveBeenCalled();
  });

  it('enforces burst rate limit and daily cap from AppConfig', async () => {
    vi.mocked(resolveRoleBySlugOrId).mockResolvedValue({
      id: 'role-fullstack',
      slug: 'fullstack',
      name: 'Full-Stack Developer',
      description: '',
    });

    vi.mocked(checkDbRateLimit)
      .mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: Date.now() + 60000 })
      .mockResolvedValueOnce({ allowed: true, remaining: 9, resetAt: Date.now() + 86400000 });

    const burstBlocked = await selectTargetRoleAction({ role: 'fullstack' });
    expect(burstBlocked.success).toBe(false);
    expect(burstBlocked.error).toMatch(/Too many role changes/i);

    vi.mocked(checkDbRateLimit)
      .mockResolvedValueOnce({ allowed: true, remaining: 4, resetAt: Date.now() + 60000 })
      .mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: Date.now() + 86400000 });

    const dailyBlocked = await selectTargetRoleAction({ role: 'fullstack' });
    expect(dailyBlocked.success).toBe(false);
    expect(dailyBlocked.error).toMatch(/Daily dream role change limit/i);
  });
});
