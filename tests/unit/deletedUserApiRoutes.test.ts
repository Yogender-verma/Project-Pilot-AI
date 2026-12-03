import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetSupabaseUser = vi.fn();
const mockUserFindUnique = vi.fn();
const mockCheckDbRateLimit = vi.fn();
const mockGetAllConfig = vi.fn();
const mockCreateAdminClient = vi.fn();

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseUser: (...args: unknown[]) => mockGetSupabaseUser(...args),
  createAdminClient: (...args: unknown[]) => mockCreateAdminClient(...args),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
    },
  },
}));

vi.mock('@/lib/config', () => ({
  getAllConfig: (...args: unknown[]) => mockGetAllConfig(...args),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkDbRateLimit: (...args: unknown[]) => mockCheckDbRateLimit(...args),
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: { send: vi.fn() },
}));

vi.mock('@/lib/ai/parseResume', () => ({
  runResumeParsePipeline: vi.fn(),
  parseResumeStructured: vi.fn(),
  saveAndRebuildParsedResume: vi.fn(),
}));

vi.mock('@/lib/ai/parsePortfolio', () => ({
  runPortfolioParsePipeline: vi.fn(),
  saveAndRebuildParsedPortfolio: vi.fn(),
  setPortfolioProfileState: vi.fn(),
  formatFriendlyPortfolioError: vi.fn((e: unknown) => String(e)),
}));

vi.mock('@/lib/skills/rebuild', () => ({
  rebuildUserSkills: vi.fn(),
}));

describe('Deleted / unauthenticated user protection across user data routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSupabaseUser.mockResolvedValue({
      id: 'auth-deleted-1',
      email: 'deleted@example.com',
      app_metadata: {},
      user_metadata: {},
    });
    mockUserFindUnique.mockResolvedValue({
      id: 'db-user-1',
      authId: 'auth-deleted-1',
      role: 'USER',
      deletedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    mockCheckDbRateLimit.mockResolvedValue({ allowed: true, resetAt: Date.now() + 60_000 });
    mockGetAllConfig.mockResolvedValue({
      aiLimits: { maxPdfBytes: 5 * 1024 * 1024, maxRawTextChars: 15000 },
      rateLimits: {
        resumeUploadMax: 10,
        resumeUploadWindowMs: 60_000,
        portfolioUploadMax: 10,
        portfolioUploadWindowMs: 60_000,
      },
    });
    mockCreateAdminClient.mockReturnValue({
      storage: {
        from: vi.fn(() => ({
          upload: vi.fn(),
          remove: vi.fn(),
          createSignedUrl: vi.fn(),
        })),
      },
    });
  });

  const deletedCases: Array<{
    name: string;
    invoke: () => Promise<Response>;
  }> = [
    {
      name: 'POST /api/resumes/upload',
      invoke: async () => {
        const { POST } = await import('@/app/api/resumes/upload/route');
        const req = new Request('http://localhost/api/resumes/upload', {
          method: 'POST',
          body: new FormData(),
        });
        return POST(req);
      },
    },
    {
      name: 'POST /api/resumes/parse',
      invoke: async () => {
        const { POST } = await import('@/app/api/resumes/parse/route');
        const req = new Request('http://localhost/api/resumes/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawText: 'Sample resume text' }),
        });
        return POST(req);
      },
    },
    {
      name: 'PATCH /api/resumes/parse',
      invoke: async () => {
        const { PATCH } = await import('@/app/api/resumes/parse/route');
        const req = new Request('http://localhost/api/resumes/parse', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ skills: ['React'] }),
        });
        return PATCH(req);
      },
    },
    {
      name: 'GET /api/resumes',
      invoke: async () => {
        const { GET } = await import('@/app/api/resumes/route');
        return GET();
      },
    },
    {
      name: 'DELETE /api/resumes',
      invoke: async () => {
        const { DELETE } = await import('@/app/api/resumes/route');
        return DELETE();
      },
    },
    {
      name: 'GET /api/settings/export',
      invoke: async () => {
        const { GET } = await import('@/app/api/settings/export/route');
        return GET();
      },
    },
    {
      name: 'POST /api/settings/timezone',
      invoke: async () => {
        const { POST } = await import('@/app/api/settings/timezone/route');
        const req = new Request('http://localhost/api/settings/timezone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ timezone: 'Asia/Kolkata' }),
        });
        return POST(req);
      },
    },
  ];

  it.each(deletedCases)('returns 403 for soft-deleted account on $name', async ({ invoke }) => {
    const res = await invoke();
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/deleted/i);
    expect(mockCheckDbRateLimit).not.toHaveBeenCalled();
  });

  it.each(deletedCases)('returns 401 when unauthenticated on $name', async ({ invoke }) => {
    mockGetSupabaseUser.mockResolvedValueOnce(null);
    const res = await invoke();
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toMatch(/unauthorized/i);
  });
});
