import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getLearningPathForUser } from '@/lib/learning';
import { buildDbMentorContext, truncateChatHistory } from '@/lib/ai/chat';
import { POST as chatPost } from '@/app/api/chat/route';
import {
  PATCH as patchSession,
  DELETE as deleteSession,
} from '@/app/api/chat/[sessionId]/route';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { getSupabaseUser } from '@/lib/supabase/server';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { streamMentorChat } from '@/lib/ai/client';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    youtubeLink: { findMany: vi.fn() },
    userProject: { findFirst: vi.fn() },
    user: { findUnique: vi.fn() },
    aiSession: {
      create: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    aiMessage: { create: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn() },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  },
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: vi.fn(),
}));

vi.mock('@/lib/ai/client', () => ({
  streamMentorChat: vi.fn(),
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Phase 7: Learning path and grounded chatbot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
  });

  it('returns saved videos ordered by qualityScore and marks empty skills as no videos yet', async () => {
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(computeAndSaveReadiness).mockResolvedValue({
      roleId: 'r1',
      roleSlug: 'backend',
      roleName: 'Backend Developer',
      readiness: { total: 40, skillsScore: 50, projectsScore: 20, consistencyScore: 0 },
      currentStreak: 0,
      longestStreak: 0,
      gap: {
        have: [],
        missing: [
          { skillId: 'sk-pg', slug: 'postgresql', name: 'PostgreSQL', weight: 10, isCore: true, confidence: 0 },
        ],
        weak: [
          { skillId: 'sk-doc', slug: 'docker', name: 'Docker', weight: 7, isCore: false, confidence: 0.4 },
        ],
      },
    });
    vi.mocked(prisma.youtubeLink.findMany).mockResolvedValue([
      { id: 'v1', skillId: 'sk-pg', url: 'https://youtube.com/watch?v=1', title: 'PG Course', channel: 'Chan', qualityScore: 9.5 },
    ] as never);

    const res = await getLearningPathForUser('u1');
    expect(res.items).toHaveLength(2);
    expect(res.items[0].videos).toHaveLength(1);
    expect(res.items[0].statusMessage).toBeNull();
    expect(res.items[1].statusMessage).toBe('no videos yet');
    expect(res.items[1].queuedForFetch).toBe(true);
  });

  it('truncates chat history to message and token budgets', () => {
    const msgs = [
      { role: 'user' as const, content: 'A'.repeat(400) }, // 100 tokens
      { role: 'assistant' as const, content: 'B'.repeat(400) }, // 100 tokens
      { role: 'user' as const, content: 'C'.repeat(200) }, // 50 tokens
    ];

    const truncated = truncateChatHistory(msgs, 5, 150);
    expect(truncated).toHaveLength(2);
    expect(truncated[0].content.startsWith('B')).toBe(true);
    expect(truncated[1].content.startsWith('C')).toBe(true);
  });

  it('assembles chat context strictly from DB and enforces DB rate limits', async () => {
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(computeAndSaveReadiness).mockResolvedValue({
      roleId: 'r1',
      roleSlug: 'backend',
      roleName: 'Backend Developer',
      readiness: { total: 55, skillsScore: 70, projectsScore: 40, consistencyScore: 50 },
      currentStreak: 3,
      longestStreak: 5,
      gap: {
        have: [],
        missing: [{ skillId: 'sk-doc', slug: 'docker', name: 'Docker', weight: 7, isCore: false, confidence: 0 }],
        weak: [],
      },
    });
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue({
      progressPct: 33,
      template: { title: 'URL Shortener' },
      milestones: [{ milestoneTemplate: { title: 'PostgreSQL schema' } }],
    } as never);

    const ctx = await buildDbMentorContext('u1');
    expect(ctx.targetRole).toBe('Backend Developer');
    expect(ctx.activeProject).toEqual({
      title: 'URL Shortener',
      progressPct: 33,
      nextMilestoneTitle: 'PostgreSQL schema',
    });

    // POST /api/chat rate limit 429 check
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-1' } as never);
    vi.mocked(checkDbRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: Date.now() + 30_000,
    });

    const req429 = new Request('http://localhost/api/chat', {
      method: 'POST',
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
    });
    expect((await chatPost(req429)).status).toBe(429);

    // Allowed request ignores client-supplied userContext and uses DB context
    vi.mocked(checkDbRateLimit).mockResolvedValueOnce({
      allowed: true,
      remaining: 19,
      resetAt: Date.now() + 60_000,
    });
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      fullName: 'Student',
      dreamRole: 'Backend Developer',
      skills: [],
    } as never);
    vi.mocked(streamMentorChat).mockResolvedValue({
      ok: true,
      response: new Response('stream-ok', { status: 200 }),
    });

    const reqOk = new Request('http://localhost/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'What next?' }],
        userContext: { name: 'Spoofed', careerGoal: 'SpoofedRole', skills: ['SpoofedSkill'] },
      }),
    });
    const resOk = await chatPost(reqOk);
    expect(resOk.status).toBe(200);
    const systemPromptArg = vi.mocked(streamMentorChat).mock.calls[0][0].systemPrompt;
    expect(systemPromptArg).toContain('URL Shortener');
    expect(systemPromptArg).not.toContain('SpoofedRole');
  });

  it('sets truncated title from first question, keeps title unchanged on follow-ups, supports rename, and removes messages on delete', async () => {
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-1' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      fullName: 'Student',
      dreamRole: 'Backend Developer',
      skills: [],
    } as never);
    vi.mocked(checkDbRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 19,
      resetAt: Date.now() + 60_000,
    });
    vi.mocked(computeAndSaveReadiness).mockResolvedValue(null as never);
    vi.mocked(prisma.userProject.findFirst).mockResolvedValue(null);
    vi.mocked(streamMentorChat).mockResolvedValue({
      ok: true,
      response: new Response('stream-ok', { status: 200 }),
    });

    const longFirstQ =
      'How should I design idempotent webhook handlers for billing events with PostgreSQL locks?';
    vi.mocked(prisma.aiSession.create).mockResolvedValueOnce({
      id: 'sess-100',
      title: 'How should I design idempotent webhook handlers...',
    } as never);

    const firstRes = await chatPost(
      new Request('http://localhost/api/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: longFirstQ }] }),
      }),
    );
    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get('X-Mentor-Session-Id')).toBe('sess-100');
    expect(prisma.aiSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          userId: 'u1',
          title: 'How should I design idempotent webhook handlers...',
        },
      }),
    );

    // Follow-up message into existing session MUST NOT change title
    vi.mocked(prisma.aiSession.create).mockClear();
    vi.mocked(prisma.aiSession.findFirst).mockResolvedValueOnce({
      id: 'sess-100',
      title: 'How should I design idempotent webhook handlers...',
    } as never);
    await chatPost(
      new Request('http://localhost/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: 'sess-100',
          messages: [
            { role: 'user', content: longFirstQ },
            { role: 'assistant', content: 'Use an inbox table.' },
            { role: 'user', content: 'Follow up question should never alter title' },
          ],
        }),
      }),
    );
    expect(prisma.aiSession.create).not.toHaveBeenCalled();

    // Rename works cleanly
    vi.mocked(prisma.aiSession.updateMany).mockResolvedValueOnce({ count: 1 } as never);
    const renameRes = await patchSession(
      new Request('http://localhost/api/chat/sess-100', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Webhook Locks Discussion' }),
      }),
      { params: Promise.resolve({ sessionId: 'sess-100' }) },
    );
    expect(renameRes.status).toBe(200);
    expect(prisma.aiSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'sess-100', userId: 'u1' },
        data: { title: 'Webhook Locks Discussion' },
      }),
    );

    // Delete removes both messages and the session
    vi.mocked(prisma.aiSession.findFirst).mockResolvedValueOnce({ id: 'sess-100' } as never);
    const delRes = await deleteSession(
      new Request('http://localhost/api/chat/sess-100', { method: 'DELETE' }),
      { params: Promise.resolve({ sessionId: 'sess-100' }) },
    );
    expect(delRes.status).toBe(200);
    expect(prisma.aiMessage.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'sess-100', userId: 'u1' },
    });
    expect(prisma.aiSession.deleteMany).toHaveBeenCalledWith({
      where: { id: 'sess-100', userId: 'u1' },
    });
  });
});
