import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { decryptToken, signOAuthState, verifyOAuthState } from '@/lib/crypto/tokens';

const { mockPrisma, mockGetSupabaseUser, mockOctokitAuthenticatedUser, mockScan, mockRebuild, mockReadiness } = vi.hoisted(() => ({
  mockPrisma: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    connectedAccount: {
      upsert: vi.fn(),
      deleteMany: vi.fn(),
      findUnique: vi.fn(),
    },
    githubRepoCache: {
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  mockGetSupabaseUser: vi.fn(),
  mockOctokitAuthenticatedUser: vi.fn(),
  mockScan: vi.fn(),
  mockRebuild: vi.fn(),
  mockReadiness: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: mockPrisma }));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseUser: mockGetSupabaseUser }));
vi.mock('@/lib/supabase/syncUser', () => ({
  syncSupabaseUser: vi.fn(async () => ({ id: 'db-u1' })),
}));
vi.mock('@/lib/config', () => ({
  getConfig: vi.fn(async () => ({ githubSyncMax: 10, githubSyncWindowMs: 300_000 })),
}));
vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9, resetAt: Date.now() + 60_000 })),
}));
vi.mock('@/lib/skills/rebuild', () => ({
  rebuildUserSkills: mockRebuild,
}));
vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: mockReadiness,
}));
vi.mock('@octokit/rest', () => ({
  Octokit: class {
    users = {
      getAuthenticated: mockOctokitAuthenticatedUser,
    };
  },
}));

import { GET as connectGet } from '@/app/api/github/connect/route';
import { GET as callbackGet } from '@/app/api/github/callback/route';
import { disconnectGithubConnection } from '@/lib/github/client';

describe('Phase F0: Dedicated server-side GitHub OAuth flow', () => {
  const origKey = process.env.TOKEN_ENCRYPTION_KEY;
  const origId = process.env.GITHUB_CLIENT_ID;
  const origSecret = process.env.GITHUB_CLIENT_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    process.env.GITHUB_CLIENT_ID = 'gh_test_client_id';
    process.env.GITHUB_CLIENT_SECRET = 'gh_test_client_secret';

    mockGetSupabaseUser.mockResolvedValue({ id: 'auth-u1', email: 'u1@example.com' });
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'db-u1' });
    mockPrisma.connectedAccount.upsert.mockResolvedValue({
      id: 'ca-1',
      provider: 'GITHUB',
      username: 'octocat-dev',
      connectedAt: new Date(),
    });
    mockPrisma.user.update.mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockPrisma) => Promise<unknown>) =>
      fn(mockPrisma),
    );
    mockScan.mockResolvedValue({ connected: true, scannedRepos: 1, cacheHits: 0, rateLimited: false });
    mockRebuild.mockResolvedValue({ added: [], removed: [], unchanged: [], needsConfirmation: [] });
    mockReadiness.mockResolvedValue({ readiness: { total: 0 } });
  });

  afterEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = origKey;
    process.env.GITHUB_CLIENT_ID = origId;
    process.env.GITHUB_CLIENT_SECRET = origSecret;
    vi.unstubAllGlobals();
  });

  it('signs and verifies HMAC state and rejects tampering or expiration', () => {
    const key = process.env.TOKEN_ENCRYPTION_KEY!;
    const valid = signOAuthState({ userId: 'db-u1', exp: Date.now() + 60_000 }, key);
    expect(verifyOAuthState<{ userId: string }>(valid, key).userId).toBe('db-u1');

    const [payload, sig] = valid.split('.');
    const tampered = `${payload}.${sig.slice(0, -2)}XX`;
    expect(() => verifyOAuthState(tampered, key)).toThrow(/Invalid OAuth state signature/);

    const expired = signOAuthState({ userId: 'db-u1', exp: Date.now() - 1_000 }, key);
    expect(() => verifyOAuthState(expired, key)).toThrow(/OAuth state expired/);
  });

  it('connect redirects to GitHub with signed state, minimal scopes, and nonce cookie', async () => {
    const req = new NextRequest('http://localhost:3000/api/github/connect?next=/onboarding?step=5');
    const res = await connectGet(req);

    expect(res.status).toBe(307);
    const location = res.headers.get('location') || '';
    const redirectUrl = new URL(location);
    expect(redirectUrl.origin).toBe('https://github.com');
    expect(redirectUrl.pathname).toBe('/login/oauth/authorize');
    expect(redirectUrl.searchParams.get('client_id')).toBe('gh_test_client_id');
    expect(redirectUrl.searchParams.get('scope')).toBe('read:user public_repo');

    const stateParam = redirectUrl.searchParams.get('state');
    expect(stateParam).toBeTruthy();
    const verified = verifyOAuthState<{ userId: string; authId: string; next: string; nonce: string }>(
      stateParam!,
    );
    expect(verified.userId).toBe('db-u1');
    expect(verified.authId).toBe('auth-u1');
    expect(verified.next).toBe('/onboarding?step=5');

    const cookieHeader = res.headers.get('set-cookie') || '';
    expect(cookieHeader).toContain(`gh_oauth_nonce=${verified.nonce}`);
  });

  it('callback rejects mismatched nonce and stores encrypted token in ConnectedAccount on success', async () => {
    const state = signOAuthState({
      userId: 'db-u1',
      authId: 'auth-u1',
      next: '/dashboard/github',
      nonce: 'nonce-123',
      exp: Date.now() + 60_000,
    });

    // Wrong nonce cookie -> error redirect, no DB write
    const badReq = new NextRequest(
      `http://localhost:3000/api/github/callback?code=oauth_code&state=${encodeURIComponent(state)}`,
      { headers: { cookie: 'gh_oauth_nonce=wrong-nonce' } },
    );
    const badRes = await callbackGet(badReq);
    expect(badRes.status).toBe(307);
    expect(badRes.headers.get('location')).toContain('github_error=');
    expect(mockPrisma.connectedAccount.upsert).not.toHaveBeenCalled();

    // Valid callback -> exchanges token, encrypts with TOKEN_ENCRYPTION_KEY, upserts ConnectedAccount
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: 'gho_plain_secret_token_xyz',
          scope: 'read:user,public_repo',
        }),
      }),
    );
    mockOctokitAuthenticatedUser.mockResolvedValue({
      data: { id: 987654, login: 'octocat-dev' },
    });

    const goodReq = new NextRequest(
      `http://localhost:3000/api/github/callback?code=oauth_code&state=${encodeURIComponent(state)}`,
      { headers: { cookie: 'gh_oauth_nonce=nonce-123' } },
    );
    const goodRes = await callbackGet(goodReq);
    expect(goodRes.status).toBe(307);
    expect(goodRes.headers.get('location')).toBe(
      'http://localhost:3000/dashboard/github?github=connected',
    );

    expect(mockPrisma.connectedAccount.upsert).toHaveBeenCalledTimes(1);
    const callArg = mockPrisma.connectedAccount.upsert.mock.calls[0][0];
    const storedEnc = callArg.create.accessTokenEnc as string;
    expect(storedEnc).not.toContain('gho_plain_secret_token_xyz');
    expect(decryptToken(storedEnc)).toBe('gho_plain_secret_token_xyz');
  });

  it('disconnect deletes encrypted token and GithubRepoCache', async () => {
    await disconnectGithubConnection('db-u1');
    expect(mockPrisma.connectedAccount.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'db-u1', provider: 'GITHUB' },
    });
    expect(mockPrisma.githubRepoCache.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'db-u1' },
    });
  });
});
