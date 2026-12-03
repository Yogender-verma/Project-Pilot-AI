import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { scanUserGithubRepos } from '@/lib/github/scan';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { getGithubOctokitForUser } from '@/lib/github/client';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    githubRepoCache: { findMany: vi.fn(), upsert: vi.fn() },
    userSkill: { count: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        githubRepoCache: { upsert: vi.fn() },
      }),
    ),
  },
}));

vi.mock('@/lib/github/client', () => ({
  getGithubOctokitForUser: vi.fn(),
}));

vi.mock('@/lib/skills/rebuild', () => ({
  rebuildUserSkills: vi.fn(async () => ({ added: [], updated: [], needsConfirmation: [] })),
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn(async () => ({})),
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Item 2: GitHub repo scan API call optimization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
  });

  it('uses a single root getContent listing per repo and only fetches manifests that exist', async () => {
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([]);
    vi.mocked(prisma.userSkill.count).mockResolvedValueOnce(0);

    const getContent = vi.fn(async ({ path: reqPath }: { path: string }) => {
      if (reqPath === '') {
        return {
          headers: { 'x-ratelimit-remaining': '4990' },
          data: [
            { type: 'file', name: 'package.json' },
            { type: 'file', name: 'README.md' },
          ],
        };
      }
      if (reqPath === 'package.json') {
        return {
          headers: { 'x-ratelimit-remaining': '4989' },
          data: {
            type: 'file',
            content: Buffer.from('{"dependencies":{"next":"16.0.0"}}').toString('base64'),
          },
        };
      }
      throw new Error(`Should not have requested missing manifest ${reqPath}`);
    });

    vi.mocked(getGithubOctokitForUser).mockResolvedValueOnce({
      username: 'octo',
      octokit: {
        repos: {
          listForAuthenticatedUser: vi.fn(async () => ({
            headers: { 'x-ratelimit-remaining': '4992' },
            data: [
              {
                full_name: 'octo/app',
                owner: { login: 'octo' },
                name: 'app',
                fork: false,
                size: 120,
                topics: ['nextjs'],
                pushed_at: '2026-12-01T10:00:00Z',
              },
            ],
          })),
          listLanguages: vi.fn(async () => ({
            headers: { etag: '"lang-1"', 'x-ratelimit-remaining': '4991' },
            data: { TypeScript: 5000 },
          })),
          getContent,
        },
      },
    } as never);

    const res = await scanUserGithubRepos('u-1');
    expect(res.connected).toBe(true);
    expect(res.scannedRepos).toBe(1);
    expect(res.apiCallsUsed).toBe(4); // 1 list + 1 languages + 1 root listing + 1 package.json (vs 11 before)
    expect(getContent).toHaveBeenCalledTimes(2);
    expect(rebuildUserSkills).toHaveBeenCalledTimes(1);
    expect(computeAndSaveReadiness).toHaveBeenCalledTimes(1);
  });

  it('skips manifest fetches and rebuild when all cached repos return 304 and pushed_at is not newer', async () => {
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([
      {
        userId: 'u-1',
        repoFullName: 'octo/app',
        languages: { TypeScript: 5000 },
        topics: ['nextjs'],
        etag: '"lang-1"',
        commitsEtag: null,
        lastCommitSha: null,
        lastCommitPolledAt: null,
        fetchedAt: new Date('2026-12-02T10:00:00Z'),
      },
    ] as never);
    vi.mocked(prisma.userSkill.count).mockResolvedValueOnce(4);

    const getContent = vi.fn();

    vi.mocked(getGithubOctokitForUser).mockResolvedValueOnce({
      username: 'octo',
      octokit: {
        repos: {
          listForAuthenticatedUser: vi.fn(async () => ({
            headers: { 'x-ratelimit-remaining': '4990' },
            data: [
              {
                full_name: 'octo/app',
                owner: { login: 'octo' },
                name: 'app',
                fork: false,
                size: 120,
                topics: ['nextjs'],
                pushed_at: '2026-12-01T10:00:00Z',
              },
            ],
          })),
          listLanguages: vi.fn(async () => {
            throw Object.assign(new Error('Not Modified'), { status: 304 });
          }),
          getContent,
        },
      },
    } as never);

    const res = await scanUserGithubRepos('u-1');
    expect(res.connected).toBe(true);
    expect(res.cacheHits).toBe(1);
    expect(res.apiCallsUsed).toBe(2); // 1 list + 1 languages 304
    expect(getContent).not.toHaveBeenCalled();
    expect(rebuildUserSkills).not.toHaveBeenCalled();
  });

  it('scans up to 30 repos cleanly and discovers manifests inside frontend/ and backend/ subfolders', async () => {
    vi.mocked(prisma.githubRepoCache.findMany).mockResolvedValueOnce([]);
    vi.mocked(prisma.userSkill.count).mockResolvedValueOnce(0);

    const getContent = vi.fn(async ({ repo, path: reqPath }: { repo: string; path: string }) => {
      if (repo === 'monorepo-0' && reqPath === '') {
        return {
          headers: { 'x-ratelimit-remaining': '4800' },
          data: [
            { type: 'dir', name: 'frontend' },
            { type: 'dir', name: 'backend' },
            { type: 'file', name: 'README.md' },
          ],
        };
      }
      if (repo === 'monorepo-0' && reqPath === 'frontend') {
        return {
          headers: { 'x-ratelimit-remaining': '4799' },
          data: [{ type: 'file', name: 'package.json' }],
        };
      }
      if (repo === 'monorepo-0' && reqPath === 'backend') {
        return {
          headers: { 'x-ratelimit-remaining': '4798' },
          data: [{ type: 'file', name: 'requirements.txt' }],
        };
      }
      if (repo === 'monorepo-0' && (reqPath === 'frontend/package.json' || reqPath === 'backend/requirements.txt')) {
        return {
          headers: { 'x-ratelimit-remaining': '4797' },
          data: {
            type: 'file',
            content: Buffer.from(
              reqPath.endsWith('.json') ? '{"dependencies":{"react":"19.0.0"}}' : 'fastapi==0.115.0\n',
            ).toString('base64'),
          },
        };
      }
      if (reqPath === '') {
        return {
          headers: { 'x-ratelimit-remaining': '4796' },
          data: [{ type: 'file', name: 'README.md' }],
        };
      }
      throw new Error(`Unexpected manifest fetch ${repo}:${reqPath}`);
    });

    const repos = Array.from({ length: 30 }, (_, i) => ({
      full_name: i === 0 ? 'octo/monorepo-0' : `octo/svc-${i}`,
      owner: { login: 'octo' },
      name: i === 0 ? 'monorepo-0' : `svc-${i}`,
      fork: false,
      size: 100,
      topics: ['typescript'],
      pushed_at: '2026-12-01T10:00:00Z',
    }));

    vi.mocked(getGithubOctokitForUser).mockResolvedValueOnce({
      username: 'octo',
      octokit: {
        repos: {
          listForAuthenticatedUser: vi.fn(async () => ({
            headers: { 'x-ratelimit-remaining': '4850' },
            data: repos,
          })),
          listLanguages: vi.fn(async () => ({
            headers: { etag: '"lang-etag"', 'x-ratelimit-remaining': '4800' },
            data: { TypeScript: 4000 },
          })),
          getContent,
        },
      },
    } as never);

    const res = await scanUserGithubRepos('u-1');
    expect(res.connected).toBe(true);
    expect(res.scannedRepos).toBe(30);
    // monorepo-0: root ('') + frontend + backend + frontend/package.json + backend/requirements.txt = 5; 29 others: root ('') = 29; total getContent = 34
    expect(getContent).toHaveBeenCalledTimes(34);
    expect(getContent).toHaveBeenCalledWith(expect.objectContaining({ repo: 'monorepo-0', path: 'frontend/package.json' }));
    expect(getContent).toHaveBeenCalledWith(expect.objectContaining({ repo: 'monorepo-0', path: 'backend/requirements.txt' }));
    expect(res.apiCallsUsed).toBe(1 + 30 + 34); // 1 repo list + 30 listLanguages + 34 getContent = 65 calls
  });
});
