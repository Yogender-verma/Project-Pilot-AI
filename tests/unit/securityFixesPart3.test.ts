import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getSafeNextPath } from '@/lib/validation/urls';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { AccountDeletedError, getAuthenticatedDbUser } from '@/lib/auth/serverUser';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  // Keep per-request cache transparent inside isolated unit tests so sequential calls re-query DB
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
}));

describe('Part 3: Open redirect validation & per-request deleted account checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects open-redirect vectors (//, /\\, encoded slashes, schemes) and allows safe relative paths', () => {
    expect(getSafeNextPath(null)).toBeNull();
    expect(getSafeNextPath('https://evil.com/dashboard')).toBeNull();
    expect(getSafeNextPath('javascript:alert(1)')).toBeNull();
    expect(getSafeNextPath('//evil.com')).toBeNull();
    expect(getSafeNextPath('/\\evil.com')).toBeNull();
    expect(getSafeNextPath('/foo\\bar')).toBeNull();
    expect(getSafeNextPath('/%2f/evil.com')).toBeNull();
    expect(getSafeNextPath('/%2Fevil.com')).toBeNull();
    expect(getSafeNextPath('/%5cevil.com')).toBeNull();
    expect(getSafeNextPath('/%252f/evil.com')).toBeNull();
    expect(getSafeNextPath('/dashboard\r\nSet-Cookie: a=b')).toBeNull();
    expect(getSafeNextPath('/\\evil.com', '/dashboard/github')).toBe('/dashboard/github');

    expect(getSafeNextPath('/dashboard')).toBe('/dashboard');
    expect(getSafeNextPath('/reset-password')).toBe('/reset-password');
    expect(getSafeNextPath('/dashboard/projects?tab=skills#top', '/dashboard/github')).toBe(
      '/dashboard/projects?tab=skills#top',
    );
  });

  it('checks User.deletedAt in DB on every request and rejects deleted/disabled accounts even with valid JWT claims', async () => {
    vi.mocked(getSupabaseUser).mockResolvedValue({
      id: 'auth-deleted-1',
      email: 'deleted@example.com',
    } as never);

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-del',
      authId: 'auth-deleted-1',
      targetRoleId: null,
      timezone: 'UTC',
      onboardingCompleted: true,
      deletedAt: new Date('2026-12-01T00:00:00Z'),
    } as never);

    await expect(getAuthenticatedDbUser()).rejects.toThrow(AccountDeletedError);

    // Explicitly passing allowDeleted: true permits restoration flow only
    const restoredLookup = await getAuthenticatedDbUser({ allowDeleted: true });
    expect(restoredLookup.id).toBe('u-del');
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
  });
});
