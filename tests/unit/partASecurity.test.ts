import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockGetSupabaseUser,
  mockCreateClient,
  mockCheckDbRateLimit,
  mockGetConfig,
  mockParseResumeStructured,
  mockGenerateRoadmapForUser,
  mockScanUserGithubRepos,
  mockSyncSupabaseUser,
  mockPrisma,
} = vi.hoisted(() => ({
  mockGetSupabaseUser: vi.fn(),
  mockCreateClient: vi.fn(),
  mockCheckDbRateLimit: vi.fn(),
  mockGetConfig: vi.fn(),
  mockParseResumeStructured: vi.fn(),
  mockGenerateRoadmapForUser: vi.fn(),
  mockScanUserGithubRepos: vi.fn(),
  mockSyncSupabaseUser: vi.fn(),
  mockPrisma: {
    user: { findUnique: vi.fn() },
    userRoadmap: { upsert: vi.fn() },
    userProject: { findFirst: vi.fn() },
    notification: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});

vi.mock('@/lib/prisma', () => ({ prisma: mockPrisma }));
vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: mockGetSupabaseUser,
  createClient: mockCreateClient,
}));
vi.mock('@/lib/supabase/syncUser', () => ({
  syncSupabaseUser: mockSyncSupabaseUser,
}));
vi.mock('@/lib/config', () => ({
  getConfig: mockGetConfig,
}));
vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: mockCheckDbRateLimit,
}));
vi.mock('@/lib/ai/parseResume', () => ({
  parseResumeStructured: mockParseResumeStructured,
  saveAndRebuildParsedResume: vi.fn(),
}));
vi.mock('@/lib/roadmap', () => ({
  generateRoadmapForUser: mockGenerateRoadmapForUser,
  listUserRoadmapSummaries: vi.fn(async () => []),
  updateManualMilestone: vi.fn(),
}));
vi.mock('@/lib/github', () => ({
  scanUserGithubRepos: mockScanUserGithubRepos,
  pollUserLinkedRepoCommits: vi.fn(),
  disconnectGithubConnection: vi.fn(),
  getGithubOctokitForUser: vi.fn(),
}));
vi.mock('@/lib/inngest/client', () => ({
  inngest: { send: vi.fn() },
}));
vi.mock('@/lib/notifications/emit', () => ({
  syncPlatformNotificationsForUser: vi.fn(),
}));

import { POST as parseResumePost } from '@/app/api/resumes/parse/route';
import { triggerRoadmapGeneration } from '@/app/actions/roadmapActions';
import {
  linkGithubRepoToProject,
  syncGithubReposAction,
} from '@/app/actions/githubActions';
import { GET as githubConnectGet } from '@/app/api/github/connect/route';
import {
  getNotifications,
  markNotificationRead,
} from '@/app/actions/notificationActions';
import { GET as authCallbackGet } from '@/app/auth/callback/route';
import { AccountDeletedError } from '@/lib/auth/serverUser';

describe('Part A: Rate limits and error message sanitization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSupabaseUser.mockResolvedValue({
      id: 'auth-u1',
      email: 'u1@example.com',
      app_metadata: {},
      user_metadata: {},
    });
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'db-u1',
      authId: 'auth-u1',
      role: 'USER',
      deletedAt: null,
      targetRoleId: 'role-1',
    });
    mockGetConfig.mockResolvedValue({
      resumeParseMax: 10,
      resumeParseWindowMs: 300_000,
      roadmapGenerateMax: 5,
      roadmapGenerateWindowMs: 600_000,
      githubSyncMax: 10,
      githubSyncWindowMs: 300_000,
    });
  });

  it('rate-limits POST /api/resumes/parse with 429 and retry seconds without calling AI parser', async () => {
    mockCheckDbRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: Date.now() + 45_000,
    });

    const req = new Request('http://localhost/api/resumes/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: 'Experienced TypeScript developer' }),
    });

    const res = await parseResumePost(req);
    const json = (await res.json()) as { error: string; retryAfterSeconds: number };

    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(json.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(json.error).toMatch(/try again in \d+ seconds/i);
    expect(mockParseResumeStructured).not.toHaveBeenCalled();
  });

  it('rate-limits triggerRoadmapGeneration and skips generation', async () => {
    mockCheckDbRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: Date.now() + 30_000,
    });

    const res = await triggerRoadmapGeneration();
    expect(res).toMatchObject({
      skipped: false,
      queued: false,
      rateLimited: true,
    });
    expect((res as { error?: string }).error).toMatch(/try again in \d+ seconds/i);
    expect(mockGenerateRoadmapForUser).not.toHaveBeenCalled();
  });

  it('rate-limits syncGithubReposAction, linkGithubRepoToProject, and /api/github/connect', async () => {
    mockCheckDbRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: Date.now() + 25_000,
    });

    const syncRes = await syncGithubReposAction();
    expect(syncRes).toMatchObject({ success: false, rateLimited: true });
    expect((syncRes as { error?: string }).error).toMatch(/try again in \d+ seconds/i);
    expect(mockScanUserGithubRepos).not.toHaveBeenCalled();

    const linkRes = await linkGithubRepoToProject({
      userProjectId: 'proj-1',
      repoFullName: 'user/repo',
    });
    expect(linkRes.success).toBe(false);
    expect(linkRes.error).toMatch(/try again in \d+ seconds/i);

    const connectReq = new NextRequest('http://localhost:3000/api/github/connect?next=/dashboard/github');
    const connectRes = await githubConnectGet(connectReq);
    expect(connectRes.status).toBe(307);
    const location = connectRes.headers.get('location') || '';
    expect(location).toContain('github_error=');
    const errParam = new URL(location).searchParams.get('github_error') || '';
    expect(errParam).toMatch(/try again in \d+ seconds/i);
  });

  it('sanitizes raw error.message in notificationActions while preserving AccountDeletedError', async () => {
    mockPrisma.notification.findMany.mockRejectedValue(new Error('ECONNREFUSED secret_internal_host'));
    const listRes = await getNotifications({ sync: false });
    expect(listRes.success).toBe(false);
    expect(listRes.error).toBe('Unable to load notifications.');
    expect(listRes.error).not.toContain('secret_internal_host');

    mockPrisma.notification.updateMany.mockRejectedValue(new Error('SQL syntax leak'));
    const markRes = await markNotificationRead('n-1');
    expect(markRes).toEqual({ success: false, error: 'Unable to update notification.' });

    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: 'db-u1',
      authId: 'auth-u1',
      role: 'USER',
      deletedAt: new Date(),
    });
    await expect(getNotifications({ sync: false })).rejects.toBeInstanceOf(AccountDeletedError);
  });

  it('sanitizes raw Supabase error.message in /auth/callback redirects', async () => {
    mockCreateClient.mockResolvedValue({
      auth: {
        exchangeCodeForSession: vi.fn(async () => ({
          error: { message: 'Internal GoTrue token verifier detail xyz' },
        })),
        verifyOtp: vi.fn(async () => ({
          error: { message: 'OTP internal table mismatch' },
        })),
        getUser: vi.fn(async () => ({ data: { user: null } })),
      },
    });

    const codeReq = new NextRequest('http://localhost:3000/auth/callback?code=bad');
    const codeRes = await authCallbackGet(codeReq);
    const codeLoc = decodeURIComponent(codeRes.headers.get('location') || '');
    expect(codeLoc).toContain('/login?error=');
    expect(codeLoc).not.toContain('Internal GoTrue');

    const otpReq = new NextRequest('http://localhost:3000/auth/callback?token_hash=abc&type=email');
    const otpRes = await authCallbackGet(otpReq);
    const otpLoc = decodeURIComponent(otpRes.headers.get('location') || '');
    expect(otpLoc).toContain('/login?error=');
    expect(otpLoc).not.toContain('OTP internal table');
  });
});
