import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { getAllConfig, getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';

const {
  mockUpdateManualMilestone,
  mockGenerateRoadmapForUser,
  mockRebuildUserSkills,
  mockComputeAndSaveReadiness,
  mockBuildDbMentorContext,
  mockStreamMentorChat,
} = vi.hoisted(() => ({
  mockUpdateManualMilestone: vi.fn(),
  mockGenerateRoadmapForUser: vi.fn(),
  mockRebuildUserSkills: vi.fn(),
  mockComputeAndSaveReadiness: vi.fn(),
  mockBuildDbMentorContext: vi.fn(),
  mockStreamMentorChat: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
}));

vi.mock('@/lib/config', () => ({
  getConfig: vi.fn(),
  getAllConfig: vi.fn(),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: vi.fn(),
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: { send: vi.fn(async () => {}) },
}));

vi.mock('@/lib/roadmap', () => ({
  generateRoadmapForUser: mockGenerateRoadmapForUser,
  updateManualMilestone: mockUpdateManualMilestone,
  listUserRoadmapSummaries: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/skills/rebuild', async (orig) => {
  const actual = await orig<typeof import('@/lib/skills/rebuild')>();
  return {
    ...actual,
    rebuildUserSkills: mockRebuildUserSkills,
  };
});

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: mockComputeAndSaveReadiness,
  getUserStreak: vi.fn(async () => ({ currentStreak: 0, longestStreak: 0, todayIso: '2026-11-30' })),
}));

vi.mock('@/lib/ai/chat', () => ({
  buildDbMentorContext: mockBuildDbMentorContext,
  buildGroundedMentorPrompt: vi.fn((p: string) => p),
  truncateChatHistory: vi.fn((msgs: unknown[]) => msgs),
}));

vi.mock('@/lib/ai/client', () => ({
  streamMentorChat: mockStreamMentorChat,
}));

vi.mock('@/lib/ai/prompts', () => ({
  buildMentorSystemPrompt: vi.fn(() => 'system'),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    userRoadmap: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    userProject: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    userMilestone: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    userSkill: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    skill: {
      findUnique: vi.fn(),
    },
    connectedAccount: {
      findUnique: vi.fn(),
      deleteMany: vi.fn(),
    },
    githubRepoCache: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    activityDay: {
      findMany: vi.fn(),
    },
    readinessSnapshot: {
      findFirst: vi.fn(),
    },
    aiSession: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    aiMessage: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  },
}));

import {
  getRoadmap,
  getProjectMissingSkillsAction,
  getProjectTheoryAction,
  getUserProjectDetailsAction,
  setMilestone,
  startProject,
  triggerRoadmapGeneration,
} from '@/app/actions/roadmapActions';
import {
  confirmSuggestedMilestoneAction,
  dismissSuggestedMilestoneAction,
  getGithubReposDetailAction,
  linkGithubRepoToProject,
  unlinkGithubRepoFromProjectAction,
} from '@/app/actions/githubActions';
import { confirmUserSkill, dismissUserSkill } from '@/app/actions/skillActions';
import { GET as getSkillsRoute } from '@/app/api/skills/route';
import {
  DELETE as deleteChatRoute,
  GET as getChatRoute,
  POST as postChatRoute,
} from '@/app/api/chat/route';
import {
  DELETE as deleteSessionRoute,
  GET as getSessionRoute,
  PATCH as patchSessionRoute,
} from '@/app/api/chat/[sessionId]/route';
import { disconnectGithubConnection } from '@/lib/github/client';

describe('Phase I: Strict User A vs User B ownership isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(getSupabaseUser).mockResolvedValue({
      id: 'auth-user-a',
      email: 'a@example.com',
    } as never);

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-a',
      targetRoleId: 'role-a',
      timezone: 'UTC',
    } as never);

    vi.mocked(getConfig).mockResolvedValue({
      videosPerSkill: 2,
      videosPerProject: 2,
      chatMax: 20,
      chatWindowMs: 60_000,
      roadmapGenerateMax: 5,
      roadmapGenerateWindowMs: 600_000,
      githubSyncMax: 10,
      githubSyncWindowMs: 300_000,
      activityLookbackDays: 90,
    } as never);
    vi.mocked(getAllConfig).mockResolvedValue({
      rateLimits: { chatMax: 20, chatWindowMs: 60_000 },
      aiLimits: {
        chatHistoryTurns: 10,
        streamTimeoutMs: 5000,
        maxChatHistoryMessages: 20,
        maxChatHistoryTokens: 3000,
        mentorTitleMaxChars: 50,
        maxChatSessionsListed: 50,
      },
      extractionThresholds: { confirmAtOrAbove: 0.7, weakBelow: 0.6 },
      learningPath: { topMissingSkills: 6, videosPerSkill: 3, videosPerProject: 3 },
    } as never);
    vi.mocked(checkDbRateLimit).mockResolvedValue({ allowed: true, remaining: 19 } as never);
    mockBuildDbMentorContext.mockResolvedValue({ name: 'User A', roleName: 'Role', haveSkills: [], missingSkills: [], projects: [] });
    mockStreamMentorChat.mockResolvedValue({
      ok: true,
      response: new Response('ok', { status: 200 }),
    });
  });

  it('scopes roadmap reads and generation exclusively to user-a', async () => {
    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue(null);
    await getRoadmap();
    expect(prisma.userRoadmap.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_roleId: { userId: 'user-a', roleId: 'role-a' } },
      }),
    );

    mockGenerateRoadmapForUser.mockResolvedValue({ status: 'READY' });
    await triggerRoadmapGeneration('role-b');
    expect(mockGenerateRoadmapForUser).toHaveBeenCalledWith('user-a', 'role-b');
  });

  it('blocks User A from reading, starting, linking, or unlinking User B project', async () => {
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue(null);

    expect(await getUserProjectDetailsAction('user-b-proj')).toEqual({
      success: false,
      error: 'Project not found or unauthorized.',
    });
    expect(prisma.userProject.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'user-b-proj', userId: 'user-a' } }),
    );

    expect(await getProjectTheoryAction('user-b-proj')).toEqual({
      success: false,
      error: 'Project not found or unauthorized.',
    });
    vi.mocked(prisma.userSkill.findMany).mockResolvedValue([] as never);
    expect(await getProjectMissingSkillsAction('user-b-proj')).toEqual({
      success: false,
      error: 'Project not found or unauthorized.',
    });

    expect(await startProject({ userProjectId: 'user-b-proj' })).toEqual({
      success: false,
      error: 'Project not found or unauthorized.',
    });
    expect(
      await linkGithubRepoToProject({
        userProjectId: 'user-b-proj',
        repoFullName: 'usera/repo',
      }),
    ).toEqual({
      success: false,
      error: 'Project not found or unauthorized.',
    });
    expect(await unlinkGithubRepoFromProjectAction({ userProjectId: 'user-b-proj' })).toEqual({
      success: false,
      error: 'Project not found or unauthorized.',
    });
    expect(prisma.userProject.update).not.toHaveBeenCalled();
  });

  it('blocks User A from modifying, confirming, or dismissing User B milestones', async () => {
    vi.mocked(prisma.userMilestone.updateMany).mockResolvedValue({ count: 0 } as never);
    mockUpdateManualMilestone.mockRejectedValue(new Error('Milestone not found or unauthorized.'));

    await expect(
      setMilestone({ userMilestoneId: 'user-b-ms', completed: true }),
    ).rejects.toThrow(/Milestone not found or unauthorized/);
    expect(mockUpdateManualMilestone).toHaveBeenCalledWith({
      userId: 'user-a',
      userMilestoneId: 'user-b-ms',
      completed: true,
    });

    await expect(
      confirmSuggestedMilestoneAction({ userMilestoneId: 'user-b-ms' }),
    ).rejects.toThrow(/Milestone not found or unauthorized/);

    const dismissRes = await dismissSuggestedMilestoneAction({ userMilestoneId: 'user-b-ms' });
    expect(dismissRes).toEqual({
      success: false,
      error: 'Milestone not found or unauthorized.',
    });
    expect(prisma.userMilestone.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-b-ms', userProject: { userId: 'user-a' } },
      }),
    );
  });

  it('isolates UserSkill reads, confirmations, and dismissals to user-a', async () => {
    vi.mocked(prisma.userSkill.findMany).mockResolvedValue([]);
    await getSkillsRoute();
    expect(prisma.userSkill.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-a' } }),
    );

    vi.mocked(prisma.userSkill.findUnique).mockResolvedValue(null);
    const confirmRes = await confirmUserSkill({ skillId: 'skill-of-b' });
    expect(confirmRes).toEqual({ success: false, error: 'Skill not found for user' });
    expect(prisma.userSkill.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_skillId: { userId: 'user-a', skillId: 'skill-of-b' } },
      }),
    );

    await dismissUserSkill({ skillId: 'skill-of-b' });
    expect(prisma.userSkill.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_skillId: { userId: 'user-a', skillId: 'skill-of-b' } },
      }),
    );
  });

  it('isolates GitHub connected accounts and repo cache to user-a', async () => {
    vi.mocked(prisma.connectedAccount.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValue([]);
    vi.mocked(prisma.activityDay.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userProject.findMany).mockResolvedValue([]);
    vi.mocked(prisma.readinessSnapshot.findFirst).mockResolvedValue(null);

    await getGithubReposDetailAction();
    expect(prisma.connectedAccount.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_provider: { userId: 'user-a', provider: 'GITHUB' } },
      }),
    );
    expect(prisma.githubRepoCache.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-a' } }),
    );

    vi.mocked(prisma.user.update).mockResolvedValue({} as never);
    await disconnectGithubConnection('user-a');
    expect(prisma.connectedAccount.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-a', provider: 'GITHUB' },
    });
    expect(prisma.githubRepoCache.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-a' },
    });
  });

  it('isolates AiSession and AiMessage GET, POST, PATCH, and DELETE strictly to user-a', async () => {
    vi.mocked(prisma.aiSession.findMany).mockResolvedValue([]);
    expect((await getChatRoute()).status).toBe(200);
    expect(prisma.aiSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-a' } }),
    );

    vi.mocked(prisma.aiSession.create).mockResolvedValue({
      id: 'sess-a1',
      title: 'Review my gaps',
    } as never);

    const postReq = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Review my gaps' }],
      }),
    });
    expect((await postChatRoute(postReq)).status).toBe(200);
    expect(mockBuildDbMentorContext).toHaveBeenCalledWith('user-a');
    expect(prisma.aiMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: 'user-a', sessionId: 'sess-a1', role: 'user' }),
      }),
    );

    // Cross-user isolation: User A cannot post into, read, rename, or delete User B session
    vi.mocked(prisma.aiSession.findFirst).mockResolvedValue(null);
    const postForeignReq = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-of-user-b',
        messages: [{ role: 'user', content: 'Hijack' }],
      }),
    });
    expect((await postChatRoute(postForeignReq)).status).toBe(404);

    const getForeignRes = await getSessionRoute(
      new Request('http://localhost/api/chat/sess-of-user-b'),
      { params: Promise.resolve({ sessionId: 'sess-of-user-b' }) },
    );
    expect(getForeignRes.status).toBe(404);
    expect(prisma.aiSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'sess-of-user-b', userId: 'user-a' } }),
    );

    vi.mocked(prisma.aiSession.updateMany).mockResolvedValue({ count: 0 } as never);
    const patchForeignRes = await patchSessionRoute(
      new Request('http://localhost/api/chat/sess-of-user-b', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Stolen' }),
      }),
      { params: Promise.resolve({ sessionId: 'sess-of-user-b' }) },
    );
    expect(patchForeignRes.status).toBe(404);
    expect(prisma.aiSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'sess-of-user-b', userId: 'user-a' } }),
    );

    vi.mocked(prisma.aiSession.findFirst).mockResolvedValue(null);
    const deleteForeignRes = await deleteSessionRoute(
      new Request('http://localhost/api/chat/sess-of-user-b', { method: 'DELETE' }),
      { params: Promise.resolve({ sessionId: 'sess-of-user-b' }) },
    );
    expect(deleteForeignRes.status).toBe(404);

    expect((await deleteChatRoute()).status).toBe(200);
    expect(prisma.aiMessage.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-a' },
    });
    expect(prisma.aiSession.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-a' },
    });
  });
});
