import { describe, it, expect, vi, beforeEach } from 'vitest';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { invalidateSkillCatalogCache } from '@/lib/skills/catalog';
import { mergeSkills } from '@/lib/skills/merge';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { optionalHttpsUrlSchema } from '@/lib/validation/urls';
import { GET as portfolioGet, DELETE as portfolioDelete } from '@/app/api/portfolio/route';
import { POST as portfolioUploadPost } from '@/app/api/portfolio/upload/route';
import {
  POST as portfolioParsePost,
  PATCH as portfolioParsePatch,
} from '@/app/api/portfolio/parse/route';
import { PATCH as settingsPortfolioPatch } from '@/app/api/settings/portfolio/route';
import { GET as publicProfileGet } from '@/app/api/public/[username]/route';
import DisabledPublicPortfolioPage from '@/app/u/[username]/page';

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    skill: { findMany: vi.fn() },
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    portfolioProfile: { upsert: vi.fn(), deleteMany: vi.fn() },
    userSkill: { deleteMany: vi.fn(), upsert: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
  createAdminClient: vi.fn(),
}));

const MOCK_CONFIG = [
  { key: 'scoreWeights', value: { skills: 45, projects: 35, consistency: 20, coreSkillMultiplier: 1.5 } },
  { key: 'extractionThresholds', value: { dropBelow: 0.25, acceptAt: 0.6, weakBelow: 0.65, contextMatchBoost: 0.15 } },
  { key: 'sourceWeights', value: { resume: 0.75, github: 0.85, linkedin: 0.7, portfolio: 0.72, manual: 1.0, learned: 0.9 } },
  {
    key: 'githubLimits',
    value: {
      maxRepos: 30,
      maxConcurrency: 4,
      maxFilesScanned: 1000,
      recencyHalfLifeDays: 180,
      minRepoSizeKb: 1,
      manifestFiles: ['package.json'],
      maxManifestBytes: 65536,
      maxWebhookBodyBytes: 262144,
      activityPollIntervalMinutes: 15,
      activityCommitPageSize: 30,
      activityLookbackDays: 7,
    },
  },
  { key: 'consistency', value: { windowDays: 30, streakBonusPerDay: 2, maxStreakBonus: 20 } },
  { key: 'roadmap', value: { projectsPerLevel: 3, topMissingSkillsForWhy: 5 } },
  {
    key: 'aiLimits',
    value: {
      jsonTimeoutMs: 15000,
      streamTimeoutMs: 25000,
      maxPromptTokens: 4000,
      maxChatHistoryMessages: 20,
      maxChatHistoryTokens: 3000,
      maxResumeChars: 25000,
      maxPdfPages: 10,
      maxPdfBytes: 10485760,
    },
  },
  { key: 'learningPath', value: { topMissingSkills: 6, videosPerSkill: 3, videosPerProject: 3 } },
  {
    key: 'youtube',
    value: {
      maxResultsPerQuery: 5,
      minDurationSeconds: 180,
      maxDurationSeconds: 7200,
      language: 'en',
      minLikeViewRatio: 0.01,
      dailyQuotaUnits: 9000,
      searchCostUnits: 100,
      videoDetailsCostUnits: 1,
    },
  },
  {
    key: 'rateLimits',
    value: {
      chatMax: 20,
      chatWindowMs: 60000,
      resumeUploadMax: 10,
      resumeUploadWindowMs: 300000,
      portfolioUploadMax: 10,
      portfolioUploadWindowMs: 300000,
      rebuildMax: 15,
      rebuildWindowMs: 300000,
      roleChangeMax: 5,
      roleChangeWindowMs: 600000,
      roleChangeDailyMax: 10,
    },
  },
  {
    key: 'cache',
    value: {
      configTtlMs: 300000,
      skillAliasTtlMs: 300000,
      repoCacheTtlHours: 6,
      webhookRetentionDays: 30,
      rateLimitRetentionDays: 7,
      catalogRevalidateSeconds: 3600,
      resumeSignedUrlSeconds: 300,
    },
  },
];

describe('Retired portfolio & public profile endpoints + no-portfolio readiness safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    invalidateSkillCatalogCache();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(MOCK_CONFIG as never);
    vi.mocked(prisma.skill.findMany).mockResolvedValue([
      { id: 's-ts', slug: 'typescript', name: 'TypeScript', category: 'Languages', aliases: ['typescript', 'ts'], contextHints: [] },
      { id: 's-dk', slug: 'docker', name: 'Docker', category: 'DevOps', aliases: ['docker'], contextHints: [] },
    ] as never);
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: unknown) => {
      if (typeof fn === 'function') {
        return (fn as (tx: unknown) => Promise<unknown>)({
          userSkill: {
            deleteMany: prisma.userSkill.deleteMany,
            upsert: prisma.userSkill.upsert,
          },
        });
      }
      return [];
    });
  });

  it('rejects insecure URLs while allowing valid HTTPS URLs in shared validator', () => {
    expect(optionalHttpsUrlSchema.safeParse('https://dev.example.com/projects').success).toBe(true);
    expect(optionalHttpsUrlSchema.safeParse('http://insecure.example.com').success).toBe(false);
    expect(optionalHttpsUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
  });

  it('returns 410 on all /api/portfolio/* and /api/settings/portfolio routes without reading DB or storage', async () => {
    const responses = await Promise.all([
      portfolioUploadPost(),
      portfolioParsePost(),
      portfolioParsePatch(),
      portfolioGet(),
      portfolioDelete(),
      settingsPortfolioPatch(),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(410);
    }
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.portfolioProfile.upsert).not.toHaveBeenCalled();
    expect(prisma.portfolioProfile.deleteMany).not.toHaveBeenCalled();
  });

  it('returns 404 on /api/public/[username] and invokes notFound() on /u/[username] exposing nothing', async () => {
    const apiRes = await publicProfileGet();
    expect(apiRes.status).toBe(404);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();

    expect(() => DisabledPublicPortfolioPage()).toThrow('NEXT_NOT_FOUND');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('handles users with no portfolio cleanly during skill rebuild and preserves existing merge rules', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-empty',
      skills: ['TypeScript'],
      linkedinText: null,
      resumeProfile: null,
      portfolioProfile: null,
      githubRepoCache: [],
      userSkills: [],
    } as never);

    const noPortfolioDiff = await rebuildUserSkills('u-empty', { useAi: false });
    expect(noPortfolioDiff.added).toContain('typescript');

    const merged = mergeSkills(
      [
        [
          {
            skillId: 's-ts',
            source: 'RESUME',
            confidence: 0.8,
            evidence: [{ source: 'RESUME', detail: 'matched in resume' }],
          },
        ],
        [
          {
            skillId: 's-dk',
            source: 'PORTFOLIO',
            confidence: 0.85,
            evidence: [{ source: 'PORTFOLIO', detail: 'portfolio project: Runner' }],
          },
        ],
      ],
      { resume: 0.75, github: 0.85, linkedin: 0.7, portfolio: 0.72, manual: 1, learned: 0.9 },
      { dropBelow: 0.25, acceptAt: 0.6 },
    );

    expect(merged.some((m) => m.skillId === 's-ts')).toBe(true);
    expect(merged.some((m) => m.skillId === 's-dk')).toBe(true);
  });
});
