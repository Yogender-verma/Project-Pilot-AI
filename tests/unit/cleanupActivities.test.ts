import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GET } from '@/app/api/cron/cleanup-activities/route';
import { GET as keepAliveGET } from '@/app/api/cron/keep-alive/route';
import { cleanupEphemeralRecords } from '@/lib/inngest/functions/maintenance';
import { inngestFunctions } from '@/lib/inngest/functions';
import { getConfig } from '@/lib/config';
import { prisma } from '@/lib/prisma';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    activityDay: {
      deleteMany: vi.fn(),
    },
    rateLimit: {
      deleteMany: vi.fn(),
    },
    webhookEvent: {
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
    $queryRaw: vi.fn(),
  },
}));

vi.mock('@/lib/config', () => ({
  getConfig: vi.fn().mockImplementation(async (key: string) => {
    if (key === 'cache') {
      return { webhookRetentionDays: 30, rateLimitRetentionDays: 2 };
    }
    if (key === 'githubLimits') {
      return { activityLookbackDays: 7 };
    }
    return {
      windowDays: 30,
      activeStreakLookbackDays: 60,
      commitsPerFullCreditDay: 3,
      targetActiveDaysInWindow: 15,
    };
  }),
}));

describe('Cleanup Activities Cron API Route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = 'super-secret-cron-key';
    delete process.env.ACTIVITIES_RETENTION_DAYS;
    vi.mocked(prisma.rateLimit.deleteMany).mockResolvedValue({ count: 0 } as never);
  });

  it('returns 401 if authorization header is missing', async () => {
    const req = new Request('http://localhost/api/cron/cleanup-activities');
    const res = await GET(req);

    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('Unauthorized');
  });

  it('returns 401 if authorization token is mismatched or CRON_SECRET missing', async () => {
    const req = new Request('http://localhost/api/cron/cleanup-activities', {
      headers: { authorization: 'Bearer wrong-key' },
    });
    expect((await GET(req)).status).toBe(401);

    delete process.env.CRON_SECRET;
    const reqNoSecret = new Request('http://localhost/api/cron/cleanup-activities', {
      headers: { authorization: 'Bearer undefined' },
    });
    expect((await GET(reqNoSecret)).status).toBe(401);
  });

  it('successfully cleans up old ActivityDay records using default 30 days retention', async () => {
    vi.mocked(prisma.activityDay.deleteMany).mockResolvedValue({ count: 12 } as never);

    const req = new Request('http://localhost/api/cron/cleanup-activities', {
      headers: { authorization: 'Bearer super-secret-cron-key' },
    });
    const res = await GET(req);

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.deleted).toBe(12);

    expect(prisma.activityDay.deleteMany).toHaveBeenCalledWith({
      where: {
        date: {
          lt: expect.any(Date),
        },
      },
    });

    const calledArg = vi.mocked(prisma.activityDay.deleteMany).mock.calls[0][0] as {
      where?: { date?: { lt?: Date } };
    };
    const cutoffDate = calledArg?.where?.date?.lt;
    expect(cutoffDate).toBeInstanceOf(Date);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    expect(Math.abs(cutoffDate!.getTime() - thirtyDaysAgo.getTime())).toBeLessThan(5000);
  });

  it('never prunes fewer days than consistency.windowDays and respects larger env retention', async () => {
    process.env.ACTIVITIES_RETENTION_DAYS = '15';
    vi.mocked(prisma.activityDay.deleteMany).mockResolvedValue({ count: 5 } as never);

    const req = new Request('http://localhost/api/cron/cleanup-activities', {
      headers: { authorization: 'Bearer super-secret-cron-key' },
    });
    const clampedRes = await GET(req);

    expect(clampedRes.status).toBe(200);
    const clampedJson = await clampedRes.json();
    expect(clampedJson.deleted).toBe(5);
    expect(clampedJson.retentionDays).toBe(30);

    const clampedArg = vi.mocked(prisma.activityDay.deleteMany).mock.calls[0][0] as {
      where?: { date?: { lt?: Date } };
    };
    const clampedCutoff = clampedArg?.where?.date?.lt;

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    expect(Math.abs(clampedCutoff!.getTime() - thirtyDaysAgo.getTime())).toBeLessThan(5000);

    process.env.ACTIVITIES_RETENTION_DAYS = '60';
    const extendedRes = await GET(req);
    expect(extendedRes.status).toBe(200);
    expect((await extendedRes.json()).retentionDays).toBe(60);
  });

  it('handles database errors gracefully', async () => {
    vi.mocked(prisma.activityDay.deleteMany).mockRejectedValue(new Error('DB failure'));

    const req = new Request('http://localhost/api/cron/cleanup-activities', {
      headers: { authorization: 'Bearer super-secret-cron-key' },
    });
    const res = await GET(req);

    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Internal Server Error');
  });

  it('guards keep-alive cron with CRON_SECRET and pings DB', async () => {
    const unauth = await keepAliveGET(new Request('http://localhost/api/cron/keep-alive'));
    expect(unauth.status).toBe(401);

    vi.mocked(prisma.$queryRaw).mockResolvedValue([1] as never);
    const authed = await keepAliveGET(
      new Request('http://localhost/api/cron/keep-alive', {
        headers: { authorization: 'Bearer super-secret-cron-key' },
      }),
    );
    expect(authed.status).toBe(200);
    expect((await authed.json()).ok).toBe(true);
  });

  it('prunes ActivityDay inside Inngest cleanupEphemeralRecords using the shared helper and protects lookback windows', async () => {
    vi.mocked(prisma.webhookEvent.deleteMany).mockResolvedValue({ count: 3 } as never);
    vi.mocked(prisma.rateLimit.deleteMany).mockResolvedValue({ count: 4 } as never);
    vi.mocked(prisma.activityDay.deleteMany).mockResolvedValue({ count: 9 } as never);
    vi.mocked(getConfig).mockImplementationOnce(async () => ({ webhookRetentionDays: 30, rateLimitRetentionDays: 2 }) as never);
    vi.mocked(getConfig).mockImplementationOnce(async () => ({ windowDays: 30 }) as never);
    vi.mocked(getConfig).mockImplementationOnce(async () => ({ activityLookbackDays: 90 }) as never);

    process.env.ACTIVITIES_RETENTION_DAYS = '20';
    const now = new Date('2026-12-03T04:00:00.000Z');
    const res = await cleanupEphemeralRecords(now);

    expect(res).toEqual({
      webhooksDeleted: 3,
      rateLimitsDeleted: 4,
      activitiesDeleted: 9,
      activityRetentionDays: 90,
    });
    const arg = vi.mocked(prisma.activityDay.deleteMany).mock.calls[0][0] as {
      where: { date: { lt: Date } };
    };
    const expectedCutoff = new Date(now);
    expectedCutoff.setDate(expectedCutoff.getDate() - 90);
    expect(arg.where.date.lt.getTime()).toBe(expectedCutoff.getTime());
  });

  it('ensures no scheduled cron runs on both Vercel and Inngest', () => {
    const vercelCfg = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8'),
    ) as { crons: Array<{ path: string; schedule: string }> };
    const vercelPaths = vercelCfg.crons.map((c) => c.path);
    expect(vercelPaths).toEqual(['/api/cron/purge-deleted-accounts', '/api/cron/keep-alive']);
    expect(vercelPaths).not.toContain('/api/cron/cleanup-activities');

    const registeredIds = inngestFunctions.map((fn) => fn.id());
    expect(registeredIds).not.toContain('project-pilot-supabase-keep-alive');
    expect(registeredIds.some((id) => id.includes('cleanup-ephemeral-tables'))).toBe(true);
    expect(registeredIds.some((id) => id.includes('nightly-readiness-refresh'))).toBe(true);
  });
});
