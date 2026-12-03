import { describe, expect, it } from 'vitest';
import {
  assertLocalTarget,
  assertSafeLoadTestEnvironment,
  runLoadTestSuite,
} from '@/scripts/loadtest/load-test-local';

describe('Part E: Local-only load test safety guard & 7-scenario smoke test', () => {
  it('refuses remote hosts and remote database URLs', () => {
    expect(() => assertLocalTarget('https://example.com')).toThrow(/Refusing to load-test non-local/);
    expect(() => assertLocalTarget('https://api.github.com')).toThrow(/Refusing to load-test non-local/);
    expect(() => assertLocalTarget('https://myproj.supabase.co')).toThrow(/Refusing to load-test non-local/);
    expect(() =>
      assertSafeLoadTestEnvironment({
        allowLiveDb: true,
        databaseUrl: 'postgresql://postgres:pass@db.remote.example.com:5432/postgres',
      }),
    ).toThrow(/non-local database host/);

    expect(assertLocalTarget('http://localhost:3000').hostname).toBe('localhost');
    expect(assertLocalTarget('http://127.0.0.1:4000').hostname).toBe('127.0.0.1');
  });

  it('exercises all 7 scenarios on 127.0.0.1 loopback with bounded pool usage and 429 enforcement', async () => {
    const result = await runLoadTestSuite({
      tiers: [10],
      requestsMultiplier: 20,
      simulatedQueryMs: 1,
      enforceRateLimitBurst: true,
    });

    expect(result.mode).toBe('LOCALHOST_LOOPBACK_MOCK_POOL_ZERO_EXTERNAL_TRAFFIC');
    expect(result.targetOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(result.scenarios).toHaveLength(7);

    const tier = result.tiers[0];
    expect(tier.totalRequests).toBe(200);
    expect(tier.failed5xx).toBe(0);
    expect(tier.errorRatePct).toBe(0);
    expect(tier.ok2xx).toBeGreaterThan(0);
    expect(tier.rateLimited429).toBeGreaterThan(0);
    expect(tier.peakPoolActive).toBeLessThanOrEqual(tier.poolMaxConfigured);
    expect(tier.poolTimeouts).toBe(0);
    expect(tier.avgQueriesPerReq).toBeLessThanOrEqual(5);
    expect(tier.heapDeltaMb).toBeLessThan(50);
    expect(tier.p95Ms).toBeGreaterThanOrEqual(0);
    expect(tier.rps).toBeGreaterThan(0);
  });
});
