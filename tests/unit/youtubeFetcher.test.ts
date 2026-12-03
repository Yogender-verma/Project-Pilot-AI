import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  fetchYoutubeLinksForUnlinkedTargets,
  filterAndScoreYoutubeVideos,
  parseIsoDurationSeconds,
} from '@/lib/youtube/fetch';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    skill: { findMany: vi.fn() },
    projectTemplate: { findMany: vi.fn() },
    youtubeLink: { createMany: vi.fn() },
  },
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Phase 8: YouTube fetcher and quota tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
  });

  it('parses ISO-8601 durations and filters videos by duration, language, and like/view ratio', () => {
    expect(parseIsoDurationSeconds('PT15M30S')).toBe(930);
    expect(parseIsoDurationSeconds('PT1H2M5S')).toBe(3725);
    expect(parseIsoDurationSeconds('PT45S')).toBe(45);

    const cfg = {
      maxResultsPerQuery: 5,
      minDurationSeconds: 180,
      maxDurationSeconds: 7200,
      language: 'en',
      minLikeViewRatio: 0.01,
      dailyQuotaUnits: 9000,
      searchCostUnits: 100,
      videoDetailsCostUnits: 1,
    };

    const filtered = filterAndScoreYoutubeVideos(
      [
        {
          id: 'short_vid',
          snippet: { title: 'Too short', channelTitle: 'C', defaultAudioLanguage: 'en' },
          contentDetails: { duration: 'PT1M' },
          statistics: { viewCount: '1000', likeCount: '100' },
        },
        {
          id: 'spanish_vid',
          snippet: { title: 'Spanish', channelTitle: 'C', defaultAudioLanguage: 'es' },
          contentDetails: { duration: 'PT15M' },
          statistics: { viewCount: '1000', likeCount: '100' },
        },
        {
          id: 'low_ratio',
          snippet: { title: 'Low likes', channelTitle: 'C', defaultAudioLanguage: 'en' },
          contentDetails: { duration: 'PT15M' },
          statistics: { viewCount: '10000', likeCount: '5' },
        },
        {
          id: 'good_vid_123',
          snippet: { title: 'Great Deep Dive', channelTitle: 'TechChannel', defaultAudioLanguage: 'en-US' },
          contentDetails: { duration: 'PT25M' },
          statistics: { viewCount: '50000', likeCount: '2000' },
        },
      ],
      cfg,
    );

    expect(filtered).toHaveLength(1);
    expect(filtered[0].url).toBe('https://www.youtube.com/watch?v=good_vid_123');
  });

  it('tracks quota units, verifies IDs from API response, and stops cleanly on quota cap', async () => {
    const rows = getAppConfigRows().map((r) =>
      r.key === 'youtube'
        ? {
            ...r,
            value: {
              ...(r.value as Record<string, unknown>),
              dailyQuotaUnits: 150, // enough for 1 search+details (101 units), stops before 2nd!
            },
          }
        : r,
    );
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(rows as never);
    vi.mocked(prisma.skill.findMany).mockResolvedValue([
      { id: 'sk-1', name: 'SkillOne' },
      { id: 'sk-2', name: 'SkillTwo' },
    ] as never);
    vi.mocked(prisma.projectTemplate.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.youtubeLink.createMany).mockResolvedValue({ count: 1 } as never);

    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('/search')) {
        return new Response(
          JSON.stringify({ items: [{ id: { videoId: 'vidReal123' } }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'vidReal123',
              snippet: { title: 'Verified Video', channelTitle: 'VerifiedChan', defaultAudioLanguage: 'en' },
              contentDetails: { duration: 'PT20M' },
              statistics: { viewCount: '10000', likeCount: '500' },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const summary = await fetchYoutubeLinksForUnlinkedTargets({
      apiKey: 'test-yt-key',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(summary.inserted).toBe(1);
    expect(summary.unitsUsed).toBe(101);
    expect(summary.stoppedByQuota).toBe(true);
    expect(summary.skillsProcessed).toBe(1);
    expect(prisma.youtubeLink.createMany).toHaveBeenCalledTimes(1);
  });

  it('passes a custom prismaClient to getConfig/getAllConfig and YouTube queries without calling the web singleton', async () => {
    const rows = getAppConfigRows();
    const customClient = {
      appConfig: { findMany: vi.fn().mockResolvedValue(rows) },
      skill: { findMany: vi.fn().mockResolvedValue([{ id: 'sk-custom', name: 'SQL' }]) },
      projectTemplate: { findMany: vi.fn().mockResolvedValue([]) },
      youtubeLink: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };

    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('/search')) {
        return new Response(
          JSON.stringify({ items: [{ id: { videoId: 'sqlVid1234' } }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'sqlVid1234',
              snippet: { title: 'SQL Course', channelTitle: 'DBChan', defaultAudioLanguage: 'en' },
              contentDetails: { duration: 'PT30M' },
              statistics: { viewCount: '25000', likeCount: '1200' },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const summary = await fetchYoutubeLinksForUnlinkedTargets({
      apiKey: 'test-yt-key',
      fetchImpl: mockFetch as unknown as typeof fetch,
      prismaClient: customClient as never,
    });

    expect(summary.inserted).toBe(1);
    expect(customClient.appConfig.findMany).toHaveBeenCalledTimes(1);
    expect(customClient.skill.findMany).toHaveBeenCalledTimes(1);
    expect(customClient.youtubeLink.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.appConfig.findMany).not.toHaveBeenCalled();
  });

  it('resolves session pooler URL (port 5432) and formats DB unreachable errors clearly', async () => {
    const { resolveSessionPoolerUrl, formatScriptDbError } = await import('../../scripts/db/db');

    const resolved = resolveSessionPoolerUrl(
      'postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true',
    );
    const parsed = new URL(resolved);
    expect(parsed.port).toBe('5432');
    expect(parsed.searchParams.has('pgbouncer')).toBe(false);

    const err = Object.assign(new Error('\nInvalid `prisma.appConfig.findMany()` invocation:\n\n\n'), {
      name: 'PrismaClientKnownRequestError',
      code: 'ECONNREFUSED',
      meta: { modelName: 'AppConfig' },
    });
    const formatted = formatScriptDbError(err);
    expect(formatted).toContain('port 5432');
    expect(formatted).toContain('ECONNREFUSED');
    expect(formatted).not.toContain('pass@');
  });
});
