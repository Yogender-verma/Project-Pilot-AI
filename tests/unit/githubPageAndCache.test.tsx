import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { clearPilotDataCache } from '@/hooks/usePilotData';
import type { GithubReposDetail } from '@/app/actions/githubActions';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));

vi.mock('next/dynamic', () => ({
  default: () => {
    const StubChart = () => <div data-testid="chart-stub" />;
    return StubChart;
  },
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: new Proxy(
    {},
    {
      get: (_target, prop: string) => {
        const MotionTag = ({ children, ...props }: Record<string, unknown>) =>
          React.createElement(prop, props, children as React.ReactNode);
        return MotionTag;
      },
    },
  ),
}));

const getGithubReposDetailActionMock = vi.fn();
const syncGithubReposActionMock = vi.fn();
const disconnectGithubActionMock = vi.fn();
const getDashboardOverviewActionMock = vi.fn();

vi.mock('@/app/actions/githubActions', () => ({
  getGithubReposDetailAction: () => getGithubReposDetailActionMock(),
  syncGithubReposAction: () => syncGithubReposActionMock(),
  disconnectGithubAction: () => disconnectGithubActionMock(),
}));

vi.mock('@/app/actions/dashboardActions', () => ({
  getDashboardOverviewAction: () => getDashboardOverviewActionMock(),
}));

import GitHubAnalyticsPage from '@/app/dashboard/github/page';
import MainDashboardPage from '@/components/dashboard/MainDashboardClient';

describe('/dashboard/github defensive rendering & typed PilotCacheMap isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPilotDataCache();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders full GitHub analytics data cleanly', async () => {
    const fullDetail: GithubReposDetail = {
      connected: true,
      username: 'Yogender-verma',
      connectedAt: '2026-11-01T00:00:00.000Z',
      lastSyncAt: '2026-12-01T10:00:00.000Z',
      hasPolledCommits: true,
      overallScore: 68,
      repos: [
        {
          repoFullName: 'Yogender-verma/Project-Pilot-AI',
          languages: { TypeScript: 12000, CSS: 2000 },
          topics: ['nextjs', 'prisma'],
          fetchedAt: '2026-12-01T10:00:00.000Z',
          linkedProject: { id: 'up-1', title: 'Job Board API' },
        },
      ],
      languages: [
        { name: 'TypeScript', bytes: 12000, sharePct: 86 },
        { name: 'CSS', bytes: 2000, sharePct: 14 },
      ],
      activityDays: [
        { date: '2026-11-30', commits: 4, milestones: 1 },
        { date: '2026-12-01', commits: 7, milestones: 0 },
      ],
    };
    getGithubReposDetailActionMock.mockResolvedValue(fullDetail);

    render(<GitHubAnalyticsPage />);

    await waitFor(() => {
      expect(screen.getByText('@Yogender-verma')).toBeInTheDocument();
    });

    expect(screen.getByText('11')).toBeInTheDocument();
    expect(screen.getByText('68%')).toBeInTheDocument();
    expect(screen.getByText('Yogender-verma/Project-Pilot-AI')).toBeInTheDocument();
    expect(screen.getByText('Linked: Job Board API')).toBeInTheDocument();
    expect(screen.getByText('TypeScript (86%)')).toBeInTheDocument();
  });

  it('renders clear empty state when repos, activityDays, and languages are empty', async () => {
    const emptyDetail: GithubReposDetail = {
      connected: true,
      username: 'Yogender-verma',
      connectedAt: '2026-12-01T00:00:00.000Z',
      lastSyncAt: null,
      hasPolledCommits: false,
      overallScore: 0,
      repos: [],
      languages: [],
      activityDays: [],
    };
    getGithubReposDetailActionMock.mockResolvedValue(emptyDetail);

    render(<GitHubAnalyticsPage />);

    await waitFor(() => {
      expect(screen.getByText('@Yogender-verma')).toBeInTheDocument();
    });

    expect(screen.getByText('Not synced yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Sync now/i }).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText('Link a repo to this project to get milestone suggestions'),
    ).toBeInTheDocument();
    expect(screen.getByText('No cached language data yet.')).toBeInTheDocument();
    expect(
      screen.getByText('No repositories scanned yet. Click Sync now to scan repositories.'),
    ).toBeInTheDocument();
  });

  it('does not crash if returned object has missing array/object fields', async () => {
    getGithubReposDetailActionMock.mockResolvedValue({
      connected: true,
      username: 'Yogender-verma',
    });

    render(<GitHubAnalyticsPage />);

    await waitFor(() => {
      expect(screen.getByText('@Yogender-verma')).toBeInTheDocument();
    });

    expect(screen.getByText('Not synced yet')).toBeInTheDocument();
    expect(screen.getByText('0%')).toBeInTheDocument();
  });

  it('shows retryable error state when data call fails and handles sync error responses', async () => {
    getGithubReposDetailActionMock.mockRejectedValueOnce(new Error('GitHub detail fetch failed'));

    render(<GitHubAnalyticsPage />);

    await waitFor(() => {
      expect(screen.getByText('GitHub detail fetch failed')).toBeInTheDocument();
    });

    getGithubReposDetailActionMock.mockResolvedValueOnce({
      connected: true,
      username: 'Yogender-verma',
      connectedAt: null,
      lastSyncAt: null,
      overallScore: 10,
      repos: [],
      languages: [],
      activityDays: [],
    });

    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));

    await waitFor(() => {
      expect(screen.getByText('@Yogender-verma')).toBeInTheDocument();
    });

    syncGithubReposActionMock.mockResolvedValueOnce({
      success: false,
      error: 'GitHub token expired. Please reconnect.',
    });
    fireEvent.click(screen.getAllByRole('button', { name: /Sync now/i })[0]);

    await waitFor(() => {
      expect(screen.getByText('GitHub token expired. Please reconnect.')).toBeInTheDocument();
    });
  });

  it('never shares overview summary cache key with github-detail across /dashboard and /dashboard/github', async () => {
    getDashboardOverviewActionMock.mockResolvedValue({
      shell: {
        id: 'u1',
        fullName: 'Yogender Verma',
        username: 'yogender',
        email: 'y@example.com',
        imageUrl: null,
        dreamRole: 'Backend Developer',
        targetRoleId: 'r1',
        targetRoleSlug: 'backend',
        targetRoleName: 'Backend Developer',
        weeklyHours: 10,
        githubUrl: '',
        linkedinUrl: '',
        linkedinText: '',
        portfolioUrl: null,
        timezone: 'UTC',
        onboardingCompleted: true,
        portfolioPublic: false,
        deletedAt: null,
        hasGithub: true,
        githubUsername: 'Yogender-verma',
        resumeStatus: 'READY',
        roadmapStatus: 'READY',
        readinessTotal: 50,
        searchableProjects: [],
      },
      assessment: {
        roleId: 'r1',
        roleSlug: 'backend',
        roleName: 'Backend Developer',
        readiness: { total: 50, skillsScore: 50, projectsScore: 50, consistencyScore: 50 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 1,
        longestStreak: 2,
      },
      roadmap: null,
      heatmap: { days: [], readinessTrend: [] },
      // Overview shape intentionally omits activityDays, languages, username, and overallScore
      githubDetail: {
        connected: true,
        repos: [{ repoFullName: 'Yogender-verma/repo', languages: {}, topics: [], fetchedAt: '2026-12-01T00:00:00.000Z' }],
      },
      learningPath: { items: [], statusMessage: null },
    });

    getGithubReposDetailActionMock.mockResolvedValue({
      connected: true,
      username: 'Yogender-verma',
      connectedAt: '2026-12-01T00:00:00.000Z',
      lastSyncAt: '2026-12-01T00:00:00.000Z',
      overallScore: 50,
      repos: [],
      languages: [],
      activityDays: [{ date: '2026-12-01', commits: 3, milestones: 0 }],
    });

    const dashRender = render(<MainDashboardPage />);
    await waitFor(() => {
      expect(screen.getByText('Hello, Yogender Verma')).toBeInTheDocument();
    });
    dashRender.unmount();

    // Navigating to /dashboard/github must NOT reuse the partial overview summary under 'github-detail'
    render(<GitHubAnalyticsPage />);
    await waitFor(() => {
      expect(getGithubReposDetailActionMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('@Yogender-verma')).toBeInTheDocument();
    });
    expect(screen.getByText('3')).toBeInTheDocument();

    // Guard against reintroducing mismatched seedPilotDataCache('github-detail', ...) calls
    const dashboardSrc = fs.readFileSync(
      path.join(process.cwd(), 'components', 'dashboard', 'MainDashboardClient.tsx'),
      'utf8',
    );
    expect(dashboardSrc).not.toContain("seedPilotDataCache('github-detail'");
    expect(dashboardSrc).toContain("seedPilotDataCache('github-overview'");
    expect(dashboardSrc).not.toContain("useSeedPilotCache('github-detail'");
  });

  it('verifies all usePilotData literal keys across app/ and components/ map to consistent fetchers in PilotCacheMap', () => {
    const pilotHookSrc = fs.readFileSync(
      path.join(process.cwd(), 'hooks', 'usePilotData.ts'),
      'utf8',
    );
    expect(pilotHookSrc).toContain('export interface PilotCacheMap');
    expect(pilotHookSrc).toContain('K extends PilotCacheKey');

    const walk = (dir: string, out: string[] = []): string[] => {
      if (!fs.existsSync(dir)) return out;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(ent.name)) out.push(p);
      }
      return out;
    };

    const files = [
      ...walk(path.join(process.cwd(), 'app')),
      ...walk(path.join(process.cwd(), 'components')),
    ];

    const keyToFetchers = new Map<string, Set<string>>();
    const callPattern = /usePilotData\(\s*['"]([^'"]+)['"]\s*,\s*(?:\(\)\s*=>\s*)?([a-zA-Z0-9_]+)/g;
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      let m: RegExpExecArray | null;
      while ((m = callPattern.exec(src)) !== null) {
        const [, key, fetcherName] = m;
        if (!keyToFetchers.has(key)) keyToFetchers.set(key, new Set());
        keyToFetchers.get(key)!.add(fetcherName);
      }
    }

    for (const [key, fetchers] of keyToFetchers.entries()) {
      expect(
        fetchers.size,
        `Cache key "${key}" is shared by multiple fetchers: ${Array.from(fetchers).join(', ')}`,
      ).toBe(1);
    }
  });
});
