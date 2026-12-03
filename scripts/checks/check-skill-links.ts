import fs from 'node:fs';
import path from 'node:path';
import { createScriptPrismaClient, loadScriptEnv } from '../db/db';
import { getAllConfig } from '../../lib/config';
import { validateDataDirectory } from '../../lib/data/validate';

loadScriptEnv();

interface CheckResult {
  slug: string;
  title: string;
  url: string;
  ok: boolean;
  status: number | null;
  methodUsed: 'HEAD' | 'GET';
  error?: string;
}

async function checkSingleUrl(
  url: string,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number | null; methodUsed: 'HEAD' | 'GET'; error?: string }> {
  const tryMethod = async (method: 'HEAD' | 'GET') => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'ProjectPilot-LinkChecker/1.0 (+https://github.com)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      return { status: res.status, ok: res.ok };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const head = await tryMethod('HEAD');
    if (head.ok) {
      return { ok: true, status: head.status, methodUsed: 'HEAD' };
    }
    // Many CDNs/docs sites reject HEAD with 403/405/501 while serving GET 200.
    if (head.status === 405 || head.status === 403 || head.status === 501 || head.status === 400) {
      const getRes = await tryMethod('GET');
      return {
        ok: getRes.ok,
        status: getRes.status,
        methodUsed: 'GET',
        error: getRes.ok ? undefined : `HTTP ${getRes.status}`,
      };
    }
    return {
      ok: false,
      status: head.status,
      methodUsed: 'HEAD',
      error: `HTTP ${head.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      methodUsed: 'HEAD',
      error: err instanceof Error ? err.message : 'Request failed',
    };
  }
}

async function main() {
  const bundle = validateDataDirectory(process.cwd());
  let timeoutMs = 8000;
  let concurrency = 6;

  const db = createScriptPrismaClient();
  try {
    const cfg = await getAllConfig(db.prisma);
    timeoutMs = cfg.youtube.linkCheckTimeoutMs;
    concurrency = cfg.youtube.linkCheckConcurrency;
  } catch {
    // Fallback cleanly from local app-config.json when DB is unreachable during local dry-run
    const rawCfg = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
    ) as Array<{ key: string; value: { linkCheckTimeoutMs?: number; linkCheckConcurrency?: number } }>;
    const yt = rawCfg.find((r) => r.key === 'youtube')?.value;
    if (yt?.linkCheckTimeoutMs) timeoutMs = yt.linkCheckTimeoutMs;
    if (yt?.linkCheckConcurrency) concurrency = yt.linkCheckConcurrency;
  } finally {
    await db.disconnect();
  }

  const jobs = bundle.skills.flatMap((skill) =>
    (skill.resources ?? []).map((r) => ({
      slug: skill.slug,
      title: r.title,
      url: r.url,
    })),
  );

  const results: CheckResult[] = [];
  let cursor = 0;

    const workers = Array.from({ length: Math.min(concurrency, jobs.length || 1) }, async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      let checked = await checkSingleUrl(job.url, timeoutMs);
      // Single retry for transient TCP/TLS resets on rate-limited hosts
      if (!checked.ok && checked.status === null) {
        checked = await checkSingleUrl(job.url, timeoutMs);
      }
      results.push({ ...job, ...checked });
    }
  });
  await Promise.all(workers);

  const failed = results.filter((r) => !r.ok);
  console.log(
    `Checked ${results.length} skill resource URLs across ${bundle.skills.length} skills (timeout=${timeoutMs}ms, concurrency=${concurrency}): ${results.length - failed.length} OK, ${failed.length} failed.`,
  );

  if (failed.length > 0) {
    for (const f of failed) {
      console.error(`DEAD [${f.slug}] ${f.title} -> ${f.url} (${f.error ?? f.status})`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Link check crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
