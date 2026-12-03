import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { clearPilotDataCache } from '@/hooks/usePilotData';
import { useAppStore } from '@/store/useAppStore';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
  usePathname: () => '/dashboard',
}));

vi.mock('next/dynamic', () => ({
  default: () => {
    const StubChart = () => <div data-testid="dynamic-chart" />;
    return StubChart;
  },
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
    button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
    aside: ({ children, ...props }: React.HTMLAttributes<HTMLElement>) => (
      <aside {...props}>{children}</aside>
    ),
  },
}));

vi.mock('@/lib/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn() }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  }),
}));

vi.mock('@/components/notifications/NotificationCenter', () => ({
  NotificationCenter: () => <div data-testid="notification-center" />,
}));

vi.mock('@/components/dashboard/CommandPalette', () => ({
  CommandPalette: () => null,
}));

vi.mock('@/components/dashboard/GlobalKeyboardShortcuts', () => ({
  GlobalKeyboardShortcuts: () => null,
}));

const getCurrentUserShellActionMock = vi.fn();
const getDashboardOverviewActionMock = vi.fn();

vi.mock('@/app/actions/userActions', () => ({
  getCurrentUserShellAction: () => getCurrentUserShellActionMock(),
}));

vi.mock('@/app/actions/dashboardActions', () => ({
  getDashboardOverviewAction: () => getDashboardOverviewActionMock(),
}));

import DashboardLayout from '@/components/dashboard/DashboardLayoutClient';
import MainDashboardPage from '@/components/dashboard/MainDashboardClient';

describe('Phase E: Dashboard shell & overview data wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPilotDataCache();
    useAppStore.getState().logout();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders empty states cleanly when user has no resume, no GitHub, and no roadmap', async () => {
    const emptyShell = {
      id: 'user-empty',
      fullName: 'Samira Lee',
      username: 'samira',
      email: 'samira@example.com',
      imageUrl: null,
      dreamRole: null,
      targetRoleId: null,
      targetRoleSlug: null,
      targetRoleName: null,
      weeklyHours: 8,
      githubUrl: null,
      linkedinUrl: null,
      linkedinText: null,
      timezone: 'UTC',
      onboardingCompleted: false,
      portfolioPublic: false,
      deletedAt: null,
      hasGithub: false,
      githubUsername: null,
      resumeStatus: null,
      roadmapStatus: null,
      readinessTotal: 0,
      searchableProjects: [],
    };
    getCurrentUserShellActionMock.mockResolvedValue(emptyShell);
    getDashboardOverviewActionMock.mockResolvedValue({
      shell: emptyShell,
      assessment: null,
      roadmap: null,
      heatmap: { days: [], readinessTrend: [] },
      githubDetail: { connected: false, repos: [] },
      learningPath: { items: [], statusMessage: null },
    });

    render(
      <DashboardLayout>
        <MainDashboardPage />
      </DashboardLayout>,
    );

    await waitFor(() => {
      expect(screen.getByText('Hello, Samira Lee')).toBeInTheDocument();
    });

    expect(screen.getByText('Ready Score: 0%')).toBeInTheDocument();
    expect(screen.getByText('Resume: NOT_UPLOADED')).toBeInTheDocument();
    expect(screen.getByText('Not Connected')).toBeInTheDocument();
    expect(screen.getByText('No roadmap projects generated yet')).toBeInTheDocument();
    expect(screen.getByText('No commit activity recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('No missing skills queued for learning.')).toBeInTheDocument();
  });

  it('renders live DB readiness, active roadmap project, gaps, and learning items', async () => {
    const readyShell = {
      id: 'user-ready',
      fullName: 'Jordan Kim',
      username: 'jordan',
      email: 'jordan@example.com',
      imageUrl: null,
      dreamRole: 'Target Track Role',
      targetRoleId: 'role-1',
      targetRoleSlug: 'target-track',
      targetRoleName: 'Target Track Role',
      weeklyHours: 14,
      githubUrl: null,
      linkedinUrl: null,
      linkedinText: null,
      timezone: 'UTC',
      onboardingCompleted: true,
      portfolioPublic: true,
      deletedAt: null,
      hasGithub: true,
      githubUsername: 'jordank',
      resumeStatus: 'READY',
      roadmapStatus: 'READY',
      readinessTotal: 78,
      searchableProjects: [],
    };
    getDashboardOverviewActionMock.mockResolvedValue({
      shell: readyShell,
      assessment: {
        roleId: 'role-1',
        roleName: 'Target Track Role',
        readiness: {
          total: 78,
          skillsScore: 80,
          projectsScore: 70,
          consistencyScore: 85,
        },
        gap: {
          have: [{ skillId: 's1', name: 'Core Skill' }],
          weak: [],
          missing: [{ skillId: 's2', name: 'Gap Skill One', weight: 10, isCore: true }],
        },
        currentStreak: 6,
      },
      roadmap: {
        status: 'READY',
        projects: [
          {
            id: 'up-1',
            status: 'IN_PROGRESS',
            progressPct: 60,
            whyForYou: 'Covers key distributed service fundamentals.',
            template: {
              title: 'Service Blueprint Alpha',
              summary: 'Build a resilient service.',
              level: 'INTERMEDIATE',
              readinessImpact: 18,
            },
          },
        ],
      },
      heatmap: { days: [{ date: '2026-11-29', commits: 4 }], readinessTrend: [] },
      githubDetail: { connected: true, repos: [{ id: 'r1' }] },
      learningPath: {
        items: [
          {
            skillId: 's2',
            name: 'Gap Skill One',
            gapStatus: 'MISSING',
            videos: [{ title: 'Core Walkthrough Video' }],
            statusMessage: null,
          },
        ],
        statusMessage: null,
      },
    });

    render(<MainDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('Hello, Jordan Kim')).toBeInTheDocument();
    });

    expect(screen.getByText('Score: 78%')).toBeInTheDocument();
    expect(screen.getByText('Streak: 6d')).toBeInTheDocument();
    expect(screen.getByText('Service Blueprint Alpha')).toBeInTheDocument();
    expect(screen.getByText('Gap Skill One', { selector: 'h4' })).toBeInTheDocument();
    expect(screen.getByText('Core Walkthrough Video')).toBeInTheDocument();
  });

  it('shows a retryable error state when overview backend data fails', async () => {
    getDashboardOverviewActionMock.mockRejectedValue(new Error('Database connection unavailable'));

    render(<MainDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('Database connection unavailable')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(getDashboardOverviewActionMock).toHaveBeenCalledTimes(2);
  });

  it('shows a banner asking the user to choose their role again when no valid dream role is present', async () => {
    getDashboardOverviewActionMock.mockResolvedValue({
      shell: {
        id: 'user-stale',
        fullName: 'Taylor Dev',
        username: 'taylordev',
        email: 'taylor@example.com',
        imageUrl: null,
        dreamRole: 'Retired Role',
        targetRoleId: 'deleted-role',
        targetRoleSlug: null,
        targetRoleName: null,
        weeklyHours: 10,
        githubUrl: null,
        linkedinUrl: null,
        linkedinText: null,
        timezone: 'UTC',
        onboardingCompleted: true,
        portfolioPublic: false,
        deletedAt: null,
        hasGithub: false,
        githubUsername: null,
        resumeStatus: null,
        roadmapStatus: null,
        readinessTotal: 0,
        searchableProjects: [],
      },
      assessment: null,
      noValidDreamRole: true,
      roadmap: null,
      heatmap: { days: [], readinessTrend: [] },
      githubDetail: { connected: false, repos: [] },
      learningPath: { roleSlug: '', roleName: '', items: [], noValidDreamRole: true },
    });

    render(<MainDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText(/No valid dream role selected/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Choose Dream Role/i }));
    expect(pushMock).toHaveBeenCalledWith('/dashboard/career');
  });
});
