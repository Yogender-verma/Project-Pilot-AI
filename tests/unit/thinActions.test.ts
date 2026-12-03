import { describe, it, expect, vi, beforeEach } from 'vitest';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { resolveRoleBySlugOrId } from '@/lib/roles';

import {
  getCurrentUserShellAction,
  updateAccountSettingsAction,
  getPublicPortfolioDataV2,
  syncBrowserTimezoneAction,
} from '@/app/actions/userActions';
import { isValidIanaTimeZone, normalizeIanaTimeZone } from '@/lib/validation/timezone';
import { saveOnboardingProfileAction } from '@/app/actions/onboardingActions';
import {
  getActivityHeatmapAction,
  getReadinessHistoryAction,
} from '@/app/actions/dashboardActions';
import { getUserProjectDetailsAction } from '@/app/actions/roadmapActions';
import { getGithubReposDetailAction } from '@/app/actions/githubActions';
import { listActiveSkillsAction } from '@/app/actions/skillActions';
import { getNotifications } from '@/app/actions/notificationActions';

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
}));

vi.mock('@/lib/supabase/syncUser', () => ({
  syncSupabaseUser: vi.fn(async (authUser: { id: string; email?: string }) => ({
    id: 'user-a',
    authId: authUser.id,
    email: authUser.email ?? 'a@example.com',
    onboardingCompleted: false,
  })),
}));

vi.mock('@/lib/config', () => ({
  getConfig: vi.fn(),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: vi.fn(),
}));

vi.mock('@/lib/skills/rebuild', () => ({
  rebuildUserSkills: vi.fn(async () => ({ added: [], updated: [], needsConfirmation: [] })),
  serializeSkillEvidence: vi.fn((items, flags) => ({ items, ...flags })),
}));

vi.mock('@/lib/readiness', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/readiness')>();
  return {
    ...actual,
    computeAndSaveReadiness: vi.fn(async () => ({
      readiness: { total: 0, skillsScore: 0, projectsScore: 0, consistencyScore: 0 },
      gap: { have: [], missing: [], weak: [] },
      streak: { currentStreak: 0, longestStreak: 0 },
    })),
  };
});

vi.mock('@/lib/roles', () => ({
  resolveRoleBySlugOrId: vi.fn(),
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: { send: vi.fn(async () => {}) },
}));

vi.mock('@/lib/roadmap', () => ({
  generateRoadmapForUser: vi.fn(async () => ({ status: 'READY' })),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    role: {
      findUnique: vi.fn(),
    },
    skill: {
      findMany: vi.fn(),
    },
    userSkill: {
      upsert: vi.fn(),
    },
    userRoadmap: {
      upsert: vi.fn(),
      findMany: vi.fn(),
    },
    userProject: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    userMilestone: {
      findMany: vi.fn(),
    },
    activityDay: {
      findMany: vi.fn(),
    },
    readinessSnapshot: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    connectedAccount: {
      findUnique: vi.fn(),
    },
    githubRepoCache: {
      findMany: vi.fn(),
    },
    notification: {
      upsert: vi.fn(),
      findMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: { update: prisma.user.update },
        userSkill: { upsert: prisma.userSkill.upsert },
      }),
    ),
  },
}));

describe('Phase B: Thin server actions (auth, ownership, validation, empty states)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getConfig).mockResolvedValue({
      chatMax: 20,
      chatWindowMs: 60_000,
      resumeUploadMax: 5,
      resumeUploadWindowMs: 300_000,
      rebuildMax: 10,
      rebuildWindowMs: 300_000,
      videosPerSkill: 2,
      videosPerProject: 2,
      topMissingSkills: 5,
      activityLookbackDays: 90,
    } as never);
    vi.mocked(checkDbRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      resetAt: Date.now() + 60_000,
    });
  });

  it('rejects all authenticated thin actions when unauthenticated', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue(null);

    await expect(getCurrentUserShellAction()).rejects.toThrow(/Unauthorized/i);
    await expect(
      saveOnboardingProfileAction({
        fullName: 'Test',
        targetRoleId: 'backend',
        manualSkillIds: [],
        weeklyHours: 10,
      }),
    ).rejects.toThrow(/Unauthorized/i);
    await expect(getActivityHeatmapAction()).rejects.toThrow(/Unauthorized/i);
    await expect(getReadinessHistoryAction()).rejects.toThrow(/Unauthorized/i);
    await expect(getUserProjectDetailsAction('proj-1')).rejects.toThrow(/Unauthorized/i);
    await expect(getGithubReposDetailAction()).rejects.toThrow(/Unauthorized/i);
    await expect(listActiveSkillsAction()).rejects.toThrow(/Unauthorized/i);
    await expect(updateAccountSettingsAction({ fullName: 'X' })).rejects.toThrow(/Unauthorized/i);

    // Private / missing public portfolio returns null without auth
    vi.mocked(prisma.user.findFirst).mockResolvedValue(null);
    expect(await getPublicPortfolioDataV2('private-user')).toBeNull();
  });

  it('scopes queries to authenticated user A so user B data cannot be read or modified', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-a', email: 'a@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-a',
      authId: 'auth-a',
      targetRoleId: 'role-1',
      onboardingCompleted: true,
    } as never);

    // 1. User A requests User B's project -> findFirst enforces { id: 'proj-b', userId: 'user-a' } -> returns null
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue(null);
    const projRes = await getUserProjectDetailsAction('proj-b');
    expect(projRes).toEqual({ success: false, error: 'Project not found or unauthorized.' });
    expect(prisma.userProject.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'proj-b', userId: 'user-a' },
      }),
    );

    // 2. Heatmap / readiness / GitHub queries filter strictly by userId: 'user-a'
    vi.mocked(prisma.activityDay.findMany).mockResolvedValue([]);
    vi.mocked(prisma.readinessSnapshot.findMany).mockResolvedValue([]);
    vi.mocked(prisma.readinessSnapshot.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([]);
    vi.mocked(prisma.connectedAccount.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValue([]);

    await getActivityHeatmapAction();
    expect(prisma.activityDay.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: 'user-a' }) }),
    );
    await getReadinessHistoryAction();
    expect(prisma.readinessSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-a' } }),
    );
    await getGithubReposDetailAction();
    expect(prisma.githubRepoCache.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-a' } }),
    );

    // 3. Username conflict owned by User B prevents update
    vi.mocked(prisma.user.findFirst).mockResolvedValue({ id: 'user-b' } as never);
    const updRes = await updateAccountSettingsAction({ username: 'userb' });
    expect(updRes).toEqual({ success: false, error: 'That username is already taken.' });

    // 4. getPublicPortfolioDataV2 is disabled and returns null without querying Prisma
    const findFirstCountBefore = vi.mocked(prisma.user.findFirst).mock.calls.length;
    expect(await getPublicPortfolioDataV2('userb')).toBeNull();
    expect(vi.mocked(prisma.user.findFirst).mock.calls.length).toBe(findFirstCountBefore);
  });

  it('returns safe empty states when user has no resume, GitHub, roadmap, activity, or skills', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-a', email: 'a@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-a',
      authId: 'auth-a',
      fullName: 'Student A',
      username: null,
      email: 'a@example.com',
      imageUrl: null,
      dreamRole: null,
      targetRoleId: null,
      weeklyHours: null,
      githubUrl: null,
      linkedinUrl: null,
      linkedinText: null,
      timezone: 'UTC',
      onboardingCompleted: false,
      portfolioPublic: false,
      deletedAt: null,
      connectedAccounts: [],
      resumeProfile: null,
      readinessSnapshots: [],
      userRoadmaps: [],
    } as never);

    const shell = await getCurrentUserShellAction();
    expect(shell.hasGithub).toBe(false);
    expect(shell.resumeStatus).toBeNull();
    expect(shell.roadmapStatus).toBeNull();
    expect(shell.readinessTotal).toBe(0);

    vi.mocked(prisma.activityDay.findMany).mockResolvedValue([]);
    vi.mocked(prisma.readinessSnapshot.findMany).mockResolvedValue([]);
    expect(await getActivityHeatmapAction()).toEqual({ days: [], readinessTrend: [] });
    expect(await getReadinessHistoryAction()).toEqual({ snapshots: [] });

    vi.mocked(prisma.connectedAccount.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([]);
    vi.mocked(prisma.readinessSnapshot.findFirst).mockResolvedValue(null);
    expect(await getGithubReposDetailAction()).toEqual({
      connected: false,
      username: null,
      connectedAt: null,
      lastSyncAt: null,
      hasPolledCommits: false,
      overallScore: 0,
      repos: [],
      languages: [],
      activityDays: [],
    });

    vi.mocked(prisma.skill.findMany).mockResolvedValue([]);
    expect(await listActiveSkillsAction()).toEqual({ skills: [], groups: [] });
  });

  it('validates onboarding input, enforces DB rate limits, and updates settings cleanly', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-a', email: 'a@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-a',
      onboardingCompleted: false,
    } as never);

    // Invalid weeklyHours fails Zod
    const badInput = await saveOnboardingProfileAction({
      fullName: 'Student A',
      targetRoleId: 'backend',
      manualSkillIds: [],
      weeklyHours: 0,
    });
    expect(badInput.success).toBe(false);

    // Rate limit blocks write actions cleanly
    vi.mocked(checkDbRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: Date.now() + 60_000,
    });
    const throttled = await saveOnboardingProfileAction({
      fullName: 'Student A',
      targetRoleId: 'backend',
      manualSkillIds: [],
      weeklyHours: 10,
    });
    expect(throttled.success).toBe(false);
    expect(throttled.error).toMatch(/Too many/i);

    // Valid onboarding save completes and triggers rebuild + readiness + roadmap event
    vi.mocked(resolveRoleBySlugOrId).mockResolvedValue({
      id: 'role-be',
      slug: 'backend',
      name: 'Backend Developer',
      description: '',
    });
    vi.mocked(prisma.skill.findMany).mockResolvedValue([
      { id: 'sk-1', name: 'SQL' },
    ] as never);
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'user-a' } as never);

    const saved = await saveOnboardingProfileAction({
      fullName: 'Student A',
      targetRoleId: 'backend',
      manualSkillIds: ['sk-1'],
      weeklyHours: 12,
      linkedinText: 'Used PostgreSQL',
      completeOnboarding: true,
    });
    expect(saved.success).toBe(true);
    expect(rebuildUserSkills).toHaveBeenCalledWith('user-a', { useAi: false });
    expect(computeAndSaveReadiness).toHaveBeenCalledWith('user-a', 'role-be');
    expect(prisma.userRoadmap.upsert).toHaveBeenCalled();

    // Syncing notifications uses UserRoadmap / UserProject / UserMilestone (not legacy Project)
    vi.mocked(prisma.userRoadmap.findMany).mockResolvedValue([
      { id: 'rm-1', skillsHash: 'h1', role: { name: 'Backend Developer' } },
    ] as never);
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userMilestone.findMany).mockResolvedValue([]);
    vi.mocked(prisma.notification.upsert).mockResolvedValue({} as never);
    vi.mocked(prisma.notification.findMany).mockResolvedValue([
      {
        id: 'n-1',
        title: 'Roadmap ready',
        message: 'Ready',
        type: 'roadmap_ready',
        isRead: false,
        link: '/dashboard/roadmaps',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as never);

    const notifs = await getNotifications();
    expect(notifs.success).toBe(true);
    expect(notifs.notifications).toHaveLength(1);
    expect(prisma.notification.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ type: 'roadmap_ready', userId: 'user-a' }),
      }),
    );
  });

  it('validates IANA timezones, falls back to UTC, and updates timezone only when changed', async () => {
    expect(isValidIanaTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimeZone('UTC')).toBe(true);
    expect(isValidIanaTimeZone('Mars/Olympus')).toBe(false);
    expect(normalizeIanaTimeZone('Mars/Olympus', 'UTC')).toBe('UTC');
    expect(normalizeIanaTimeZone('America/New_York', 'UTC')).toBe('America/New_York');

    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-a', email: 'a@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-a',
      authId: 'auth-a',
      targetRoleId: null,
      timezone: 'UTC',
      onboardingCompleted: true,
      deletedAt: null,
    } as never);
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'user-a' } as never);

    const resUpdated = await syncBrowserTimezoneAction('Asia/Kolkata');
    expect(resUpdated).toEqual({ updated: true, timezone: 'Asia/Kolkata' });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-a' },
      data: { timezone: 'Asia/Kolkata' },
    });

    vi.clearAllMocks();
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-a', email: 'a@example.com' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-a',
      authId: 'auth-a',
      targetRoleId: null,
      timezone: 'UTC',
      onboardingCompleted: true,
      deletedAt: null,
    } as never);

    const resUnchanged = await syncBrowserTimezoneAction('Invalid/Zone');
    expect(resUnchanged).toEqual({ updated: false, timezone: 'UTC' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
