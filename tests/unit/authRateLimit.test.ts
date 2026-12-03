import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { invalidateConfigCache } from '@/lib/config';
import { prisma } from '@/lib/prisma';
import { checkAuthRateLimit } from '@/lib/auth/rateLimitAuth';
import { POST as postAuthRateLimit } from '@/app/api/auth/rate-limit/route';
import { parseAuthRateLimitError } from '@/lib/auth/rateLimitUi';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

function loadConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Part 2 & 3: Auth brute-force & spike rate limiting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(loadConfigRows() as never);
  });

  it('hashes IP & email in RateLimit keys, checks failure count without incrementing on check, and allows college-NAT IPs under 120', async () => {
    // Call 1: IP INSERT returns 50 (allowed since authIpMax is 120); Call 2: email SELECT returns empty (0 failures)
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([{ count: 50 }] as never)
      .mockResolvedValueOnce([] as never);

    const res = await checkAuthRateLimit({
      action: 'login',
      ip: '203.0.113.42',
      email: 'Student@Example.com',
      mode: 'check',
      now: new Date('2026-12-02T12:00:00Z'),
    });

    expect(res.allowed).toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    const serializedCalls = JSON.stringify(vi.mocked(prisma.$queryRaw).mock.calls);
    expect(serializedCalls).not.toContain('203.0.113.42');
    expect(serializedCalls).not.toContain('student@example.com');
    expect(serializedCalls).toContain('auth:login:ip:');
    expect(serializedCalls).toContain('auth:login:fail:email:');
  });

  it('increments failed login counter only via record_failure and returns 429 once failures exceed authEmailMax (5)', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ count: 6 }] as never);

    const req = new NextRequest('http://localhost:3000/api/auth/rate-limit', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.7, 10.0.0.1',
      },
      body: JSON.stringify({
        action: 'login',
        email: 'victim@example.com',
        mode: 'record_failure',
      }),
    });

    const response = await postAuthRateLimit(req);
    expect(response.status).toBe(429);
    const retryHeader = Number(response.headers.get('retry-after'));
    expect(retryHeader).toBeGreaterThan(0);

    const json = (await response.json()) as {
      allowed: boolean;
      retryAfterSeconds: number;
      scope: string;
      error: string;
    };
    expect(json.allowed).toBe(false);
    expect(json.scope).toBe('email');
    expect(json.retryAfterSeconds).toBe(retryHeader);
    expect(json.error).toContain(String(json.retryAfterSeconds));
  });

  it('blocks login check when prior recorded failures already hit authEmailMax (5)', async () => {
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([{ count: 1 }] as never)
      .mockResolvedValueOnce([{ count: 5 }] as never);

    const res = await checkAuthRateLimit({
      action: 'login',
      ip: '198.51.100.7',
      email: 'locked@example.com',
      mode: 'check',
      now: new Date('2026-12-02T12:00:00Z'),
    });

    expect(res.allowed).toBe(false);
    expect(res.scope).toBe('email');
    expect(res.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('returns 429 when college-NAT IP limit (> 120) is exceeded', async () => {
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([{ count: 121 }] as never)
      .mockResolvedValueOnce([{ count: 1 }] as never);

    const req = new NextRequest('http://localhost:3000/api/auth/rate-limit', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-real-ip': '198.51.100.88',
      },
      body: JSON.stringify({ action: 'signup', email: 'newuser@example.com' }),
    });

    const response = await postAuthRateLimit(req);
    expect(response.status).toBe(429);
    const json = (await response.json()) as { scope: string; retryAfterSeconds: number };
    expect(json.scope).toBe('ip');
    expect(json.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('parses both app 429 payloads and Supabase 429 wait messages cleanly without retry loops', () => {
    const app429 = parseAuthRateLimitError({
      status: 429,
      retryAfterSeconds: 42,
      message: 'Too many attempts',
    });
    expect(app429.isRateLimited).toBe(true);
    expect(app429.retryAfterSeconds).toBe(42);
    expect(app429.message).toContain('42 seconds');

    const supabase429 = parseAuthRateLimitError({
      status: 429,
      message: 'For security purposes, you can only request this after 45 seconds.',
    });
    expect(supabase429.isRateLimited).toBe(true);
    expect(supabase429.retryAfterSeconds).toBe(45);
    expect(supabase429.message).toContain('45 seconds');

    const badPassword = parseAuthRateLimitError({
      status: 400,
      message: 'Invalid login credentials',
    });
    expect(badPassword.isRateLimited).toBe(false);
  });
});
