import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { invalidateSkillCatalogCache } from '@/lib/skills/catalog';
import { getSupabaseUser, createAdminClient } from '@/lib/supabase/server';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { extractPdfText, PdfExtractionError } from '@/lib/pdf';
import { generateStructuredJson } from '@/lib/ai/client';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { GET as resumeGet, DELETE as resumeDelete } from '@/app/api/resumes/route';
import { POST as resumeUploadPost } from '@/app/api/resumes/upload/route';

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    skill: { findMany: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn() },
    resumeProfile: { upsert: vi.fn(), deleteMany: vi.fn() },
    userSkill: { deleteMany: vi.fn(), upsert: vi.fn() },
    userProject: { count: vi.fn().mockResolvedValue(0) },
    readinessSnapshot: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: vi.fn(),
}));

vi.mock('@/lib/pdf', async () => {
  const actual = await vi.importActual<typeof import('@/lib/pdf')>('@/lib/pdf');
  return {
    ...actual,
    extractPdfText: vi.fn(),
  };
});

vi.mock('@/lib/ai/client', () => ({
  generateStructuredJson: vi.fn(),
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/app/actions/skillActions', () => ({
  confirmUserSkill: vi.fn().mockResolvedValue({ success: true }),
  dismissUserSkill: vi.fn().mockResolvedValue({ success: true }),
}));

import { ResumeCard } from '@/components/profile/ResumeCard';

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

function makeUploadRequest(file: File): Request {
  const fd = new FormData();
  fd.append('file', file);
  return {
    formData: async () => fd,
  } as unknown as Request;
}

describe('Part 3: Saved resume View, Replace, Remove & UI card', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    invalidateSkillCatalogCache();
    delete process.env.INNGEST_EVENT_KEY;

    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(MOCK_CONFIG as never);
    vi.mocked(checkDbRateLimit).mockResolvedValue({ allowed: true, remaining: 9, resetAt: Date.now() + 60_000 });
    vi.mocked(prisma.skill.findMany).mockResolvedValue([
      { id: 's-ts', slug: 'typescript', name: 'TypeScript', category: 'Languages', aliases: ['typescript'], contextHints: [] },
      { id: 's-pg', slug: 'postgresql', name: 'PostgreSQL', category: 'Databases', aliases: ['postgresql', 'postgres'], contextHints: [] },
      { id: 's-py', slug: 'python', name: 'Python', category: 'Languages', aliases: ['python'], contextHints: [] },
    ] as never);
    vi.mocked(prisma.$transaction).mockImplementation(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: unknown) => Promise<unknown>)({
          userSkill: {
            deleteMany: prisma.userSkill.deleteMany,
            upsert: prisma.userSkill.upsert,
          },
        });
      }
      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }
      return [];
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('returns a short-lived signed URL (300s from config) only to the owner and rejects other users', async () => {
    const createSignedUrlMock = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/signed/token-abc' },
      error: null,
    });
    const listMock = vi.fn().mockResolvedValue({
      data: [
        {
          name: '1700000000000-my_resume.pdf',
          created_at: '2026-11-15T10:00:00.000Z',
          metadata: { size: 245_760 },
        },
      ],
      error: null,
    });
    vi.mocked(createAdminClient).mockReturnValue({
      storage: {
        from: vi.fn().mockReturnValue({
          createSignedUrl: createSignedUrlMock,
          list: listMock,
        }),
      },
    } as never);

    vi.mocked(getSupabaseUser).mockResolvedValueOnce({ id: 'auth-owner' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-owner',
      authId: 'auth-owner',
      deletedAt: null,
      resumePath: 'auth-owner/1700000000000-my_resume.pdf',
      resumeUrl: 'auth-owner/1700000000000-my_resume.pdf',
      resumeProfile: { status: 'READY', error: null, parsedJson: {}, updatedAt: new Date() },
    } as never);

    const ownerRes = await resumeGet();
    expect(ownerRes.status).toBe(200);
    const ownerJson = await ownerRes.json();
    expect(ownerJson.signedUrl).toBe('https://storage.example/signed/token-abc');
    expect(ownerJson.expiresInSeconds).toBe(300);
    expect(ownerJson.fileName).toBe('my_resume.pdf');
    expect(ownerJson.sizeBytes).toBe(245_760);
    expect(createSignedUrlMock).toHaveBeenCalledWith(
      'auth-owner/1700000000000-my_resume.pdf',
      300,
    );

    // Cross-owner storage path check rejects with 403
    vi.mocked(getSupabaseUser).mockResolvedValueOnce({ id: 'auth-attacker' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-attacker',
      authId: 'auth-attacker',
      deletedAt: null,
      resumePath: 'auth-owner/1700000000000-my_resume.pdf',
      resumeUrl: null,
      resumeProfile: null,
    } as never);

    const rejectedRes = await resumeGet();
    expect(rejectedRes.status).toBe(403);
    const rejectedJson = await rejectedRes.json();
    expect(rejectedJson.signedUrl).toBeNull();
  });

  it('replaces an existing resume atomically, deletes the old file after saving new, and preserves old on failed upload/parse', async () => {
    const uploadMock = vi.fn().mockResolvedValue({ error: null });
    const removeMock = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createAdminClient).mockReturnValue({
      storage: {
        listBuckets: vi.fn().mockResolvedValue({ data: [{ name: 'resumes' }] }),
        from: vi.fn().mockReturnValue({
          upload: uploadMock,
          remove: removeMock,
        }),
      },
    } as never);

    // 1. Failed upload/validation keeps old file untouched
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-u1' } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      authId: 'auth-u1',
      deletedAt: null,
      resumePath: 'auth-u1/1700000000000-old.pdf',
      resumeUrl: 'auth-u1/1700000000000-old.pdf',
      skills: ['Python'],
      linkedinText: null,
      resumeProfile: null,
      portfolioProfile: null,
      githubRepoCache: [],
      userSkills: [],
    } as never);

    const badFile = new File(['NOT_A_PDF'], 'bad.pdf', { type: 'application/pdf' });
    const badRes = await resumeUploadPost(makeUploadRequest(badFile));
    expect(badRes.status).toBe(400);
    expect(removeMock).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();

    // 2. Failed inline parse during Replace removes the orphan new file and preserves old file & record
    vi.mocked(extractPdfText).mockRejectedValueOnce(
      new PdfExtractionError('no text found, please paste your resume text'),
    );
    const scannedPdf = new File(['%PDF-1.4 scanned'], 'scanned.pdf', { type: 'application/pdf' });
    const failedReplaceRes = await resumeUploadPost(makeUploadRequest(scannedPdf));
    expect(failedReplaceRes.status).toBe(422);
    const failedReplaceJson = await failedReplaceRes.json();
    expect(failedReplaceJson.keptPrevious).toBe(true);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(removeMock).toHaveBeenCalledTimes(1);
    expect(removeMock.mock.calls[0][0][0]).toMatch(/^auth-u1\/.*-scanned\.pdf$/);

    // 3. Successful Replace saves new file, updates User & ResumeProfile, then removes old file
    vi.clearAllMocks();
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(MOCK_CONFIG as never);
    vi.mocked(checkDbRateLimit).mockResolvedValue({ allowed: true, remaining: 9, resetAt: Date.now() + 60_000 });
    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-u1' } as never);
    vi.mocked(prisma.skill.findMany).mockResolvedValue([
      { id: 's-ts', slug: 'typescript', name: 'TypeScript', category: 'Languages', aliases: ['typescript'], contextHints: [] },
      { id: 's-py', slug: 'python', name: 'Python', category: 'Languages', aliases: ['python'], contextHints: [] },
    ] as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      authId: 'auth-u1',
      deletedAt: null,
      resumePath: 'auth-u1/1700000000000-old.pdf',
      resumeUrl: 'auth-u1/1700000000000-old.pdf',
      skills: ['Python'],
      linkedinText: null,
      resumeProfile: { parsedJson: { skills: ['TypeScript'], rawText: 'TypeScript dev' } },
      portfolioProfile: null,
      githubRepoCache: [],
      userSkills: [{ skillId: 's-py', source: 'MANUAL', confidence: 1, evidence: [] }],
    } as never);
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'u1' } as never);
    vi.mocked(prisma.resumeProfile.upsert).mockResolvedValue({} as never);
    vi.mocked(extractPdfText).mockResolvedValueOnce({
      text: 'Senior TypeScript Developer',
      pageCount: 1,
    });
    vi.mocked(generateStructuredJson).mockResolvedValueOnce({
      data: {
        contact: { name: 'Dev', email: 'd@example.com', phone: '', location: '' },
        education: [],
        experience: [],
        projects: [],
        skills: ['TypeScript'],
        links: [],
      },
      isFallback: false,
      rateLimited: false,
    } as never);

    const validNewPdf = new File(['%PDF-1.4 new resume'], 'updated.pdf', {
      type: 'application/pdf',
    });
    const okReplaceRes = await resumeUploadPost(makeUploadRequest(validNewPdf));
    expect(okReplaceRes.status).toBe(201);
    const okReplaceJson = await okReplaceRes.json();
    expect(okReplaceJson.path).toMatch(/^auth-u1\/.*-updated\.pdf$/);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { resumeUrl: okReplaceJson.path, resumePath: okReplaceJson.path },
      }),
    );
    expect(removeMock).toHaveBeenCalledWith(['auth-u1/1700000000000-old.pdf']);
  });

  it('removes resume file and ResumeProfile while preserving manual and confirmed skills', async () => {
    const removeMock = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createAdminClient).mockReturnValue({
      storage: {
        from: vi.fn().mockReturnValue({ remove: removeMock }),
      },
    } as never);

    vi.mocked(getSupabaseUser).mockResolvedValue({ id: 'auth-u1' } as never);
    // First call: getAuthenticatedDbUser inside DELETE /api/resumes; Second call: rebuildUserSkills
    vi.mocked(prisma.user.findUnique)
      .mockResolvedValueOnce({
        id: 'u1',
        authId: 'auth-u1',
        deletedAt: null,
        resumePath: 'auth-u1/1700000000000-cv.pdf',
        resumeUrl: 'auth-u1/1700000000000-cv.pdf',
      } as never)
      .mockResolvedValueOnce({
        id: 'u1',
        skills: ['Python'],
        linkedinText: null,
        resumeProfile: null,
        portfolioProfile: null,
        githubRepoCache: [],
        userSkills: [
          {
            skillId: 's-py',
            source: 'MANUAL',
            confidence: 1,
            evidence: [{ source: 'MANUAL', detail: 'added by user' }],
          },
          {
            skillId: 's-ts',
            source: 'MANUAL',
            confidence: 1,
            evidence: [{ source: 'MANUAL', detail: 'confirmed by user' }],
          },
          {
            skillId: 's-pg',
            source: 'RESUME',
            confidence: 0.75,
            evidence: [{ source: 'RESUME', detail: 'matched in resume' }],
          },
        ],
      } as never);
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'u1' } as never);
    vi.mocked(prisma.resumeProfile.deleteMany).mockResolvedValue({ count: 1 } as never);

    const delRes = await resumeDelete();
    expect(delRes.status).toBe(200);
    expect(removeMock).toHaveBeenCalledWith(['auth-u1/1700000000000-cv.pdf']);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { resumeUrl: null, resumePath: null },
    });
    expect(prisma.resumeProfile.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });

    // Unconfirmed RESUME-only skill (s-pg) is cleared; manual (s-py) & confirmed (s-ts) survive!
    expect(prisma.userSkill.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', skillId: { in: ['s-pg'] } },
    });
    expect(prisma.userSkill.deleteMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ skillId: expect.objectContaining({ in: expect.arrayContaining(['s-py', 's-ts']) }) }),
      }),
    );

    // Direct rebuild check confirms manual/confirmed survive
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u1',
      skills: ['Python'],
      linkedinText: null,
      resumeProfile: null,
      portfolioProfile: null,
      githubRepoCache: [],
      userSkills: [
        { skillId: 's-py', source: 'MANUAL', confidence: 1, evidence: [] },
        {
          skillId: 's-ts',
          source: 'MANUAL',
          confidence: 1,
          evidence: [{ source: 'MANUAL', detail: 'confirmed by user' }],
        },
      ],
    } as never);
    await rebuildUserSkills('u1', { useAi: false });
    expect(prisma.userSkill.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId_skillId: { userId: 'u1', skillId: 's-py' } } }),
    );
    expect(prisma.userSkill.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId_skillId: { userId: 'u1', skillId: 's-ts' } } }),
    );
  });

  it('renders ResumeCard with metadata, opens signed URL on View, shows Retry on failed Replace, and requires confirmation on Remove', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const onUploaded = vi.fn();
    const onRemoved = vi.fn();

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/resumes' && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ signedUrl: 'https://storage.example/signed/view-url' }),
        };
      }
      if (url === '/api/resumes/upload' && init?.method === 'POST') {
        return {
          ok: false,
          status: 422,
          json: async () => ({ error: 'no text found, please paste your resume text', keptPrevious: true }),
        };
      }
      if (url === '/api/resumes' && init?.method === 'DELETE') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ResumeCard
        storagePath="auth-u1/1700000000000-resume.pdf"
        fileName="resume.pdf"
        sizeBytes={102400}
        uploadedAt="2026-11-15T10:00:00.000Z"
        parseStatus="READY"
        onUploaded={onUploaded}
        onRemoved={onRemoved}
      />,
    );

    expect(screen.getByText('resume.pdf')).toBeInTheDocument();
    expect(screen.getByText(/Size: 100 KB/i)).toBeInTheDocument();
    expect(screen.getByText('READY')).toBeInTheDocument();

    // View opens signed URL
    fireEvent.click(screen.getByRole('button', { name: /View/i }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        'https://storage.example/signed/view-url',
        '_blank',
        'noopener,noreferrer',
      );
    });

    // Replace failure keeps old resume shown and displays Retry button
    const replaceInput = screen.getByLabelText('Replace resume PDF file');
    const failingPdf = new File(['%PDF-1.4 scanned'], 'broken.pdf', { type: 'application/pdf' });
    fireEvent.change(replaceInput, { target: { files: [failingPdf] } });
    await waitFor(() => {
      expect(screen.getByText('no text found, please paste your resume text')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });
    expect(screen.getByText('resume.pdf')).toBeInTheDocument();
    expect(onUploaded).not.toHaveBeenCalled();

    // Remove asks for confirmation before deleting
    fireEvent.click(screen.getByRole('button', { name: /Remove/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/resumes', expect.objectContaining({ method: 'DELETE' }));

    fireEvent.click(screen.getByRole('button', { name: /Confirm Remove/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/resumes', { method: 'DELETE' });
      expect(onRemoved).toHaveBeenCalledTimes(1);
    });
  });
});
