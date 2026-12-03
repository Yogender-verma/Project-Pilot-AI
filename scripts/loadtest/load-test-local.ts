/**
 * Safe localhost-only HTTP loopback + DB pool concurrency load tester.
 * NEVER sends traffic to real Supabase, GitHub, Gemini, YouTube, or remote hosts.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

interface AppConfigEntry {
  key: string;
  value: Record<string, unknown>;
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const FORBIDDEN_LIVE_DOMAINS = [
  'supabase.co',
  'supabase.com',
  'github.com',
  'api.github.com',
  'generativelanguage.googleapis.com',
  'googleapis.com',
];

export function assertLocalTarget(urlString: string): URL {
  const parsed = new URL(urlString);
  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_HOSTNAMES.has(host)) {
    throw new Error(
      `Refusing to load-test non-local host "${host}". Only localhost/127.0.0.1/::1 is permitted.`,
    );
  }
  for (const blocked of FORBIDDEN_LIVE_DOMAINS) {
    if (host.includes(blocked)) {
      throw new Error(`Refusing target host matching protected external domain "${blocked}".`);
    }
  }
  return parsed;
}

export function assertSafeLoadTestEnvironment(options?: {
  targetUrl?: string;
  allowLiveDb?: boolean;
  databaseUrl?: string;
}): void {
  const targetUrl = options?.targetUrl ?? process.env.LOCAL_LOAD_TARGET ?? 'http://127.0.0.1:0';
  assertLocalTarget(targetUrl);

  const dbUrl = options?.databaseUrl ?? process.env.DATABASE_URL;
  if (options?.allowLiveDb && dbUrl) {
    const parsedDb = new URL(dbUrl);
    const dbHost = parsedDb.hostname.toLowerCase();
    if (!LOCAL_HOSTNAMES.has(dbHost)) {
      throw new Error(
        `Refusing load test against non-local database host "${dbHost}". Only local databases or mocked pools are allowed.`,
      );
    }
  }
}

export function loadLocalConfig() {
  const entries = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as AppConfigEntry[];

  const cache = (entries.find((e) => e.key === 'cache')?.value ?? {}) as {
    prismaPoolMax?: number;
    prismaPoolConnectTimeoutMs?: number;
    prismaPoolConnectionTimeoutMs?: number;
    userSummarySeconds?: number;
  };
  const rateLimits = (entries.find((e) => e.key === 'rateLimits')?.value ?? {}) as {
    chatMax?: number;
    resumeParseMax?: number;
    githubSyncMax?: number;
  };

  return {
    poolMax: Number(cache.prismaPoolMax ?? 3),
    connectTimeoutMs: Number(
      cache.prismaPoolConnectTimeoutMs ?? cache.prismaPoolConnectionTimeoutMs ?? 5000,
    ),
    userSummarySeconds: Number(cache.userSummarySeconds ?? 15),
    chatMax: Number(rateLimits.chatMax ?? 20),
    resumeParseMax: Number(rateLimits.resumeParseMax ?? 10),
    githubSyncMax: Number(rateLimits.githubSyncMax ?? 10),
  };
}

class SimulatedPgPool {
  private active = 0;
  private queue: Array<() => void> = [];
  public peakActive = 0;
  public peakWaiting = 0;
  public totalQueries = 0;
  public timeouts = 0;
  private readonly maxConnections: number;
  private readonly connectTimeoutMs: number;
  private readonly simulatedQueryMs: number;

  constructor(maxConnections: number, connectTimeoutMs: number, simulatedQueryMs: number) {
    this.maxConnections = maxConnections;
    this.connectTimeoutMs = connectTimeoutMs;
    this.simulatedQueryMs = simulatedQueryMs;
  }

  async query(): Promise<void> {
    this.totalQueries += 1;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = this.queue.indexOf(grant);
        if (idx >= 0) this.queue.splice(idx, 1);
        this.timeouts += 1;
        reject(new Error('Simulated pool connection timeout'));
      }, this.connectTimeoutMs);

      const grant = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };

      if (this.active < this.maxConnections) {
        this.active += 1;
        this.peakActive = Math.max(this.peakActive, this.active);
        grant();
      } else {
        this.queue.push(grant);
        this.peakWaiting = Math.max(this.peakWaiting, this.queue.length);
      }
    });

    try {
      if (this.simulatedQueryMs > 0) {
        await new Promise((r) => setTimeout(r, this.simulatedQueryMs));
      } else {
        await new Promise((r) => setImmediate(r));
      }
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) {
        this.active += 1;
        this.peakActive = Math.max(this.peakActive, this.active);
        next();
      }
    }
  }
}

export type LoadScenarioName =
  | 'dashboardOverview'
  | 'projectsRoadmap'
  | 'careerBootstrap'
  | 'mentorChatPost'
  | 'githubAnalytics'
  | 'resumeParsePost'
  | 'settingsExport';

interface ScenarioSpec {
  name: LoadScenarioName;
  method: 'GET' | 'POST';
  path: string;
  dbQueries: number;
  rateLimitMax?: number;
}

const SCENARIOS: ScenarioSpec[] = [
  { name: 'dashboardOverview', method: 'GET', path: '/api/mock/dashboard', dbQueries: 3 },
  { name: 'projectsRoadmap', method: 'GET', path: '/api/mock/projects', dbQueries: 3 },
  { name: 'careerBootstrap', method: 'GET', path: '/api/mock/career', dbQueries: 7 },
  { name: 'githubAnalytics', method: 'GET', path: '/api/mock/github', dbQueries: 4 },
  { name: 'settingsExport', method: 'GET', path: '/api/mock/export', dbQueries: 2 },
  { name: 'mentorChatPost', method: 'POST', path: '/api/mock/chat', dbQueries: 4, rateLimitMax: 20 },
  { name: 'resumeParsePost', method: 'POST', path: '/api/mock/resume-parse', dbQueries: 3, rateLimitMax: 10 },
];

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

export interface LoadTierReport {
  concurrency: number;
  totalRequests: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  ok2xx: number;
  rateLimited429: number;
  failed5xx: number;
  errorRatePct: number;
  totalDbQueries: number;
  avgQueriesPerReq: number;
  poolMaxConfigured: number;
  peakPoolActive: number;
  peakPoolWaiting: number;
  poolTimeouts: number;
  heapDeltaMb: number;
}

export async function runLoadTestSuite(options?: {
  tiers?: number[];
  requestsMultiplier?: number;
  simulatedQueryMs?: number;
  enforceRateLimitBurst?: boolean;
}): Promise<{
  mode: string;
  targetOrigin: string;
  scenarios: LoadScenarioName[];
  config: ReturnType<typeof loadLocalConfig>;
  tiers: LoadTierReport[];
}> {
  assertSafeLoadTestEnvironment();
  const cfg = loadLocalConfig();
  const tiers = options?.tiers ?? [10, 50, 100, 500];
  const requestsMultiplier = options?.requestsMultiplier ?? 2;
  const simulatedQueryMs = options?.simulatedQueryMs ?? 1;
  const enforceRateLimitBurst = options?.enforceRateLimitBurst ?? true;

  let activePool = new SimulatedPgPool(cfg.poolMax, cfg.connectTimeoutMs, simulatedQueryMs);
  let rateCounters = new Map<string, number>();

  const specByPath = new Map(SCENARIOS.map((s) => [s.path, s]));

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const spec = specByPath.get(reqUrl.pathname);
    if (!spec) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    try {
      const userSlot = req.headers['x-mock-user']?.toString() || 'user-0';
      const limitKey = `${spec.name}:${userSlot}`;
      const limit =
        spec.name === 'mentorChatPost'
          ? cfg.chatMax
          : spec.name === 'resumeParsePost'
            ? cfg.resumeParseMax
            : spec.rateLimitMax;

      if (limit) {
        const nextCount = (rateCounters.get(limitKey) ?? 0) + 1;
        rateCounters.set(limitKey, nextCount);
        if (nextCount > limit) {
          res.writeHead(429, {
            'content-type': 'application/json',
            'retry-after': '60',
          });
          res.end(JSON.stringify({ error: 'Rate limit exceeded' }));
          return;
        }
      }

      // Simulates 1 auth/user query + bounded parallel scenario reads
      await activePool.query();
      if (spec.dbQueries > 1) {
        await Promise.all(
          Array.from({ length: spec.dbQueries - 1 }, () => activePool.query()),
        );
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, scenario: spec.name }));
    } catch {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
    }
  });

  server.keepAliveTimeout = 30_000;
  server.requestTimeout = 30_000;

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', 2048, () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind local loopback server address.');
  }
  const targetOrigin = `http://127.0.0.1:${addr.port}`;
  assertLocalTarget(targetOrigin);

  const tierReports: LoadTierReport[] = [];

  try {
    for (const concurrency of tiers) {
      activePool = new SimulatedPgPool(cfg.poolMax, cfg.connectTimeoutMs, simulatedQueryMs);
      rateCounters = new Map<string, number>();

      const totalRequests = Math.max(concurrency, concurrency * requestsMultiplier);
      const latencies: number[] = [];
      let ok2xx = 0;
      let rateLimited429 = 0;
      let failed5xx = 0;
      let nextIdx = 0;

      const heapBefore = process.memoryUsage().heapUsed;
      const tStart = performance.now();

      const agent = new http.Agent({
        keepAlive: true,
        maxSockets: Math.min(256, concurrency),
        maxFreeSockets: Math.min(64, concurrency),
      });

      const sendLoopbackRequest = (spec: ScenarioSpec, mockUser: string): Promise<number> =>
        new Promise((resolve, reject) => {
          const req = http.request(
            `${targetOrigin}${spec.path}`,
            {
              method: spec.method,
              agent,
              headers: {
                'x-mock-user': mockUser,
                'content-type': 'application/json',
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode ?? 500));
            },
          );
          req.on('error', reject);
          if (spec.method === 'POST') req.write('{}');
          req.end();
        });

      const worker = async (workerId: number) => {
        // Wait a tiny staggered interval at high concurrency so Windows TCP loopback accepts all sockets cleanly
        const rampDelayMs = Math.min(80, Math.floor((workerId / Math.max(1, concurrency)) * 60));
        if (rampDelayMs > 0) {
          await new Promise((r) => setTimeout(r, rampDelayMs));
        }

        while (true) {
          const i = nextIdx++;
          if (i >= totalRequests) break;

          const spec = SCENARIOS[i % SCENARIOS.length];
          // Concentrate chat/resume bursts onto fewer hot mock users when enforcing 429 burst verification
          const mockUser =
            enforceRateLimitBurst && spec.rateLimitMax
              ? `hot-user-${i % 2}`
              : `user-${i % Math.max(10, concurrency)}`;

          const reqStart = performance.now();
          try {
            const status = await sendLoopbackRequest(spec, mockUser);
            if (status >= 200 && status < 300) ok2xx += 1;
            else if (status === 429) rateLimited429 += 1;
            else failed5xx += 1;
          } catch {
            failed5xx += 1;
          } finally {
            latencies.push(performance.now() - reqStart);
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: concurrency }, (_, wid) => worker(wid)));
      } finally {
        agent.destroy();
      }

      const wallMs = Math.max(1, performance.now() - tStart);
      const heapAfter = process.memoryUsage().heapUsed;
      latencies.sort((a, b) => a - b);

      tierReports.push({
        concurrency,
        totalRequests,
        rps: Number(((totalRequests / wallMs) * 1000).toFixed(1)),
        p50Ms: percentile(latencies, 50),
        p95Ms: percentile(latencies, 95),
        p99Ms: percentile(latencies, 99),
        maxMs: percentile(latencies, 100),
        ok2xx,
        rateLimited429,
        failed5xx,
        errorRatePct: Number(((failed5xx / totalRequests) * 100).toFixed(2)),
        totalDbQueries: activePool.totalQueries,
        avgQueriesPerReq: Number((activePool.totalQueries / totalRequests).toFixed(2)),
        poolMaxConfigured: cfg.poolMax,
        peakPoolActive: activePool.peakActive,
        peakPoolWaiting: activePool.peakWaiting,
        poolTimeouts: activePool.timeouts,
        heapDeltaMb: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
      });
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  return {
    mode: 'LOCALHOST_LOOPBACK_MOCK_POOL_ZERO_EXTERNAL_TRAFFIC',
    targetOrigin,
    scenarios: SCENARIOS.map((s) => s.name),
    config: cfg,
    tiers: tierReports,
  };
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  runLoadTestSuite()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
