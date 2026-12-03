import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { getGithubOctokitForUser } from './client';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';
import type { GithubRepoSignalInput } from '@/lib/skills/extractors';

export interface GithubScanResult {
  connected: boolean;
  scannedRepos: number;
  cacheHits: number;
  rateLimited: boolean;
  resetAt?: string;
  pushedAtByRepo?: Record<string, string | null>;
  apiCallsUsed?: number;
  rateLimitRemaining?: number | null;
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      results.push(await worker(current));
    }
  });

  await Promise.all(workers);
  return results;
}

function isGithubRateLimitError(err: unknown): { limited: boolean; resetAt?: string } {
  if (!err || typeof err !== 'object') return { limited: false };
  const e = err as { status?: number; response?: { headers?: Record<string, string> } };
  const headers = e.response?.headers || {};
  const remaining = headers['x-ratelimit-remaining'];
  const reset = headers['x-ratelimit-reset'];
  if ((e.status === 403 || e.status === 429) && (remaining === '0' || e.status === 429)) {
    const resetAt = reset ? new Date(Number(reset) * 1000).toISOString() : undefined;
    return { limited: true, resetAt };
  }
  return { limited: false };
}

/**
 * Scans user's GitHub repositories with pagination caps, ETag conditional requests
 * via GithubRepoCache, concurrency limits, and graceful degradation when not connected.
 */
export async function scanUserGithubRepos(userId: string): Promise<GithubScanResult> {
  const conn = await getGithubOctokitForUser(userId);
  if (!conn) {
    return { connected: false, scannedRepos: 0, cacheHits: 0, rateLimited: false };
  }

  const config = await getAllConfig();
  const {
    maxRepos,
    maxConcurrency,
    manifestFiles,
    maxManifestBytes,
    minRepoSizeKb,
    manifestSubdirs = ['frontend', 'backend', 'client', 'server', 'api'],
    minRateLimitRemaining = 50,
  } = config.githubLimits;

  const { octokit } = conn;
  let rateLimited = false;
  let resetAt: string | undefined;
  let apiCallsUsed = 0;
  let rateLimitRemaining: number | null = null;

  const trackHeaders = (headers?: Record<string, unknown>) => {
    const rawRem = headers?.['x-ratelimit-remaining'];
    if (rawRem !== undefined && rawRem !== null && rawRem !== '') {
      const parsedRem = Number(rawRem);
      if (Number.isFinite(parsedRem)) {
        rateLimitRemaining = parsedRem;
      }
    }
  };

  let listedRepos: Array<{
    full_name: string;
    owner: { login: string };
    name: string;
    fork: boolean;
    size?: number;
    topics?: string[];
    pushed_at?: string | null;
  }> = [];

  try {
    const perPage = Math.min(100, maxRepos);
    const pages = Math.ceil(maxRepos / perPage);
    for (let page = 1; page <= pages; page++) {
      apiCallsUsed += 1;
      const res = await octokit.repos.listForAuthenticatedUser({
        sort: 'pushed',
        direction: 'desc',
        per_page: perPage,
        page,
        affiliation: 'owner,collaborator',
      });
      trackHeaders(res.headers as Record<string, unknown> | undefined);
      listedRepos.push(...res.data);
      if (res.data.length < perPage || listedRepos.length >= maxRepos) break;
    }
    listedRepos = listedRepos.slice(0, maxRepos);
  } catch (err) {
    const rl = isGithubRateLimitError(err);
    if (rl.limited) {
      return {
        connected: true,
        scannedRepos: 0,
        cacheHits: 0,
        rateLimited: true,
        resetAt: rl.resetAt,
        apiCallsUsed,
        rateLimitRemaining: 0,
      };
    }
    throw err;
  }

  const pushedAtByRepo: Record<string, string | null> = {};
  for (const r of listedRepos) {
    pushedAtByRepo[r.full_name] = r.pushed_at ?? null;
  }

  const [existingCacheRows, existingGithubSkillCount] = await Promise.all([
    prisma.githubRepoCache.findMany({
      where: {
        userId,
        repoFullName: { in: listedRepos.map((r) => r.full_name) },
      },
    }),
    typeof prisma.userSkill?.count === 'function'
      ? prisma.userSkill.count({ where: { userId, source: 'GITHUB' } })
      : Promise.resolve(0),
  ]);
  const cacheByRepo = new Map(existingCacheRows.map((c) => [c.repoFullName, c]));

  let cacheHits = 0;
  let anyRepoChanged = false;
  const eligibleMeta: Array<{
    repo: (typeof listedRepos)[number];
    hasUserCommits: boolean;
    languages: Record<string, number>;
    topics: string[];
    etag: string | null;
  }> = [];

  await runWithConcurrency(listedRepos, maxConcurrency, async (repo) => {
    if (rateLimited) return;
    if ((repo.size ?? 0) < minRepoSizeKb) return;

    const owner = repo.owner.login;
    const name = repo.name;

    // Skip forks unless the user has commits in them
    let hasUserCommits = !repo.fork;
    if (repo.fork && conn.username) {
      try {
        apiCallsUsed += 1;
        const commitsRes = await octokit.repos.listCommits({
          owner,
          repo: name,
          author: conn.username,
          per_page: 1,
        });
        trackHeaders(commitsRes.headers as Record<string, unknown> | undefined);
        hasUserCommits = commitsRes.data.length > 0;
      } catch {
        hasUserCommits = false;
      }
      if (!hasUserCommits) return;
    }

    const cached = cacheByRepo.get(repo.full_name);
    let languages: Record<string, number> =
      cached?.languages && typeof cached.languages === 'object'
        ? (cached.languages as Record<string, number>)
        : {};
    let etag = cached?.etag ?? null;
    let langWas304 = false;

    try {
      apiCallsUsed += 1;
      const langRes = await octokit.repos.listLanguages({
        owner,
        repo: name,
        headers: etag ? { 'If-None-Match': etag } : undefined,
      });
      trackHeaders(langRes.headers as Record<string, unknown> | undefined);
      languages = langRes.data;
      etag = typeof langRes.headers.etag === 'string' ? langRes.headers.etag : etag;
    } catch (err) {
      const e = err as { status?: number };
      if (e.status === 304) {
        cacheHits += 1;
        langWas304 = true;
      } else if (e.status === 404 || e.status === 409) {
        return; // empty or missing repo
      } else {
        const rl = isGithubRateLimitError(err);
        if (rl.limited) {
          rateLimited = true;
          resetAt = rl.resetAt;
          return;
        }
      }
    }

    const topics = repo.topics || [];
    const pushedMs = repo.pushed_at ? Date.parse(repo.pushed_at) : NaN;
    const fetchedMs = cached?.fetchedAt ? cached.fetchedAt.getTime() : NaN;
    const unchangedPush =
      Boolean(cached) &&
      Number.isFinite(pushedMs) &&
      Number.isFinite(fetchedMs) &&
      pushedMs <= fetchedMs;
    const sameTopics =
      Boolean(cached) &&
      JSON.stringify([...(cached?.topics ?? [])].sort()) === JSON.stringify([...topics].sort());

    if (!(langWas304 && unchangedPush && sameTopics)) {
      anyRepoChanged = true;
    }

    eligibleMeta.push({
      repo,
      hasUserCommits,
      languages,
      topics,
      etag,
    });
  });

  if (
    eligibleMeta.length > 0 &&
    !anyRepoChanged &&
    !rateLimited &&
    existingGithubSkillCount > 0
  ) {
    return {
      connected: true,
      scannedRepos: eligibleMeta.length,
      cacheHits,
      rateLimited: false,
      resetAt,
      pushedAtByRepo,
      apiCallsUsed,
      rateLimitRemaining,
    };
  }

  const repoSignals: GithubRepoSignalInput[] = [];
  const cacheUpdates: Array<{
    repoFullName: string;
    languages: Record<string, number>;
    topics: string[];
    etag: string | null;
  }> = [];

  await runWithConcurrency(eligibleMeta, maxConcurrency, async (entry) => {
    const { repo, hasUserCommits, languages, topics, etag } = entry;
    const owner = repo.owner.login;
    const name = repo.name;
    const manifests: Array<{ filename: string; content: string }> = [];

    if (!rateLimited && manifestFiles.length > 0) {
      const subdirSet = new Set(manifestSubdirs.map((d) => d.trim().toLowerCase()).filter(Boolean));
      const manifestSet = new Set(manifestFiles.map((m) => m.toLowerCase()));
      let manifestsToFetch = manifestFiles;
      const matchingSubdirs: string[] = [];
      let skipRepoManifests = false;

      // Single root listing call avoids up to N 404 requests per repository.
      try {
        apiCallsUsed += 1;
        const rootRes = await octokit.repos.getContent({
          owner,
          repo: name,
          path: '',
        });
        trackHeaders(rootRes.headers as Record<string, unknown> | undefined);
        if (Array.isArray(rootRes.data)) {
          const rootFiles = new Set<string>();
          for (const item of rootRes.data) {
            if (!item || typeof item.name !== 'string') continue;
            if (item.type === 'file') {
              rootFiles.add(item.name.toLowerCase());
            } else if (item.type === 'dir' && subdirSet.has(item.name.toLowerCase())) {
              matchingSubdirs.push(item.name);
            }
          }
          manifestsToFetch = manifestFiles.filter(
            (m) => m.includes('/') || rootFiles.has(m.toLowerCase()),
          );

          // Bounded subfolder manifest lookup for common monorepo roots (frontend/, backend/, client/, server/, api/)
          for (const subdir of matchingSubdirs) {
            if (
              rateLimited ||
              (rateLimitRemaining !== null && rateLimitRemaining <= minRateLimitRemaining)
            ) {
              break;
            }
            try {
              apiCallsUsed += 1;
              const subRes = await octokit.repos.getContent({
                owner,
                repo: name,
                path: subdir,
              });
              trackHeaders(subRes.headers as Record<string, unknown> | undefined);
              if (Array.isArray(subRes.data)) {
                for (const subItem of subRes.data) {
                  if (
                    subItem &&
                    subItem.type === 'file' &&
                    typeof subItem.name === 'string' &&
                    manifestSet.has(subItem.name.toLowerCase())
                  ) {
                    manifestsToFetch.push(`${subdir}/${subItem.name}`);
                  }
                }
              }
            } catch (subErr) {
              const rl = isGithubRateLimitError(subErr);
              if (rl.limited) {
                rateLimited = true;
                resetAt = rl.resetAt;
                break;
              }
            }
          }
        }
      } catch (err) {
        const e = err as { status?: number };
        if (e.status === 404 || e.status === 409) {
          skipRepoManifests = true;
        } else {
          const rl = isGithubRateLimitError(err);
          if (rl.limited) {
            rateLimited = true;
            resetAt = rl.resetAt;
            skipRepoManifests = true;
          }
        }
      }

      if (!skipRepoManifests) {
        for (const manifestPath of manifestsToFetch) {
          if (rateLimited) break;
          try {
            apiCallsUsed += 1;
            const fileRes = await octokit.repos.getContent({
              owner,
              repo: name,
              path: manifestPath,
            });
            trackHeaders(fileRes.headers as Record<string, unknown> | undefined);
            if (!Array.isArray(fileRes.data) && fileRes.data.type === 'file' && 'content' in fileRes.data) {
              const buf = Buffer.from(fileRes.data.content, 'base64');
              if (buf.byteLength <= maxManifestBytes) {
                manifests.push({ filename: manifestPath, content: buf.toString('utf8') });
              }
            }
          } catch (err) {
            const e = err as { status?: number };
            if (e.status === 404) continue;
            const rl = isGithubRateLimitError(err);
            if (rl.limited) {
              rateLimited = true;
              resetAt = rl.resetAt;
              break;
            }
          }
        }
      }
    }

    cacheUpdates.push({
      repoFullName: repo.full_name,
      languages,
      topics,
      etag,
    });

    repoSignals.push({
      fullName: repo.full_name,
      languages,
      topics,
      manifests,
      pushedAt: repo.pushed_at,
      sizeKb: repo.size,
      isFork: repo.fork,
      hasUserCommits,
    });
  });

  if (cacheUpdates.length > 0) {
    await prisma.$transaction(async (tx) => {
      for (const item of cacheUpdates) {
        await tx.githubRepoCache.upsert({
          where: {
            userId_repoFullName: {
              userId,
              repoFullName: item.repoFullName,
            },
          },
          update: {
            languages: item.languages as Prisma.InputJsonValue,
            topics: item.topics,
            etag: item.etag,
            fetchedAt: new Date(),
          },
          create: {
            userId,
            repoFullName: item.repoFullName,
            languages: item.languages as Prisma.InputJsonValue,
            topics: item.topics,
            etag: item.etag,
          },
        });
      }
    });
  }

  await rebuildUserSkills(userId, { useAi: false, extraGithubRepos: repoSignals });
  try {
    await computeAndSaveReadiness(userId);
  } catch (err) {
    if (!isNoValidDreamRoleError(err)) throw err;
  }

  return {
    connected: true,
    scannedRepos: repoSignals.length,
    cacheHits,
    rateLimited,
    resetAt,
    pushedAtByRepo,
    apiCallsUsed,
    rateLimitRemaining,
  };
}
