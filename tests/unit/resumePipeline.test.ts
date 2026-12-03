import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extractPdfText } from '@/lib/pdf';
import { runResumeParsePipeline, saveAndRebuildParsedResume } from '@/lib/ai/parseResume';
import { prisma } from '@/lib/prisma';
import { rebuildUserSkills } from '@/lib/skills/rebuild';

const mockGetText = vi.fn();
const mockDestroy = vi.fn(() => Promise.resolve());

vi.mock('pdf-parse', () => {
  return {
    PDFParse: class MockPDFParse {
      getText = mockGetText;
      destroy = mockDestroy;
    },
  };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    resumeProfile: {
      upsert: vi.fn(),
    },
    skill: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'sk-node', slug: 'nodejs', name: 'Node.js', category: 'backend', aliases: ['node'], contextHints: [] },
        { id: 'sk-pg', slug: 'postgresql', name: 'PostgreSQL', category: 'database', aliases: ['postgres'], contextHints: [] },
      ]),
    },
  },
}));

vi.mock('@/lib/config', () => ({
  getConfig: vi.fn(async (key: string) => {
    if (key === 'aiLimits') {
      return {
        jsonTimeoutMs: 5000,
        streamTimeoutMs: 10000,
        maxPromptTokens: 4000,
        maxChatHistoryMessages: 20,
        maxChatHistoryTokens: 3000,
        maxResumeChars: 25000,
        maxPdfPages: 10,
        maxPdfBytes: 10 * 1024 * 1024,
      };
    }
    return { skillAliasTtlMs: 0, configTtlMs: 0 };
  }),
}));

vi.mock('@/lib/ai/client', () => ({
  generateStructuredJson: vi.fn(async ({ fallback }: { fallback: () => unknown }) => ({
    data: fallback(),
    isFallback: true,
  })),
}));

vi.mock('@/lib/skills/rebuild', () => ({
  rebuildUserSkills: vi.fn(),
}));

describe('Phase 3: Resume PDF extraction & parsedJson rebuild', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('extracts text from valid PDF within limits', async () => {
    mockGetText.mockResolvedValue({
      total: 2,
      text: '  Software Engineer with Node.js and PostgreSQL  ',
    });

    const buf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');
    const res = await extractPdfText(buf, { maxPdfBytes: 1024 * 1024, maxPdfPages: 10 });

    expect(res.pageCount).toBe(2);
    expect(res.text).toBe('Software Engineer with Node.js and PostgreSQL');
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  });

  it('throws clear error for scanned/empty PDFs with no selectable text', async () => {
    mockGetText.mockResolvedValue({ total: 1, text: '   \n\t  ' });

    const buf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');
    await expect(
      extractPdfText(buf, { maxPdfBytes: 1024 * 1024, maxPdfPages: 10 }),
    ).rejects.toThrow('no text found, please paste your resume text');
  });

  it('rejects oversized PDFs and PDFs exceeding page limit', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(500)]);
    await expect(
      extractPdfText(big, { maxPdfBytes: 100, maxPdfPages: 10 }),
    ).rejects.toThrow(/exceeds maximum allowed size/);

    mockGetText.mockResolvedValue({ total: 15, text: 'Some text' });
    const okSize = Buffer.from('%PDF-1.4\n%%EOF', 'ascii');
    await expect(
      extractPdfText(okSize, { maxPdfBytes: 1024, maxPdfPages: 10 }),
    ).rejects.toThrow(/exceeding the limit of 10 pages/);
  });

  it('persists edited parsedJson and triggers rebuildUserSkills', async () => {
    vi.mocked(prisma.resumeProfile.upsert).mockResolvedValue({} as never);
    vi.mocked(rebuildUserSkills).mockResolvedValue({
      added: ['docker'],
      updated: [],
      needsConfirmation: [],
    });

    const result = await saveAndRebuildParsedResume('user-1', {
      skills: ['Docker'],
      projects: [{ name: 'Gateway', description: 'Built API', tech: ['Docker'] }],
    });

    expect(prisma.resumeProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1' },
      }),
    );
    expect(rebuildUserSkills).toHaveBeenCalledWith('user-1', { useAi: false });
    expect(result.skillDiff.added).toEqual(['docker']);
  });

  it('runs inline PDF parse pipeline to READY and marks FAILED cleanly on empty PDF', async () => {
    vi.mocked(prisma.resumeProfile.upsert).mockResolvedValue({} as never);
    vi.mocked(rebuildUserSkills).mockResolvedValue({
      added: ['nodejs', 'postgresql'],
      updated: [],
      needsConfirmation: [],
    });

    mockGetText.mockResolvedValueOnce({
      total: 1,
      text: 'Backend Engineer building Node.js APIs with PostgreSQL',
    });

    const buf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');
    const okRes = await runResumeParsePipeline({ userId: 'user-inline-1', buffer: buf });
    expect(okRes.status).toBe('READY');
    if (okRes.status === 'READY') {
      expect(okRes.parsedJson.skills).toEqual(expect.arrayContaining(['Node.js', 'PostgreSQL']));
      expect(okRes.skillDiff.added).toEqual(['nodejs', 'postgresql']);
    }

    mockGetText.mockResolvedValueOnce({ total: 1, text: '   ' });
    const failRes = await runResumeParsePipeline({ userId: 'user-inline-1', buffer: buf });
    expect(failRes).toEqual({
      status: 'FAILED',
      error: 'no text found, please paste your resume text',
    });
    expect(prisma.resumeProfile.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { userId: 'user-inline-1' },
        update: { status: 'FAILED', error: 'no text found, please paste your resume text' },
      }),
    );
  });
});
