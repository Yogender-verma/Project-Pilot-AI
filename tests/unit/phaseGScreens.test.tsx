import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { clearPilotDataCache } from '@/hooks/usePilotData';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));

vi.mock('next/dynamic', () => ({
  default: () => {
    const Stub = () => <div data-testid="chart-stub" />;
    return Stub;
  },
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: new Proxy(
    {},
    {
      get: (_target, prop: string) => {
        const Tag = ({ children, ...props }: Record<string, unknown>) =>
          React.createElement(prop, props, children as React.ReactNode);
        return Tag;
      },
    },
  ),
}));

const getCareerBootstrapActionMock = vi.fn();
const getMyReadinessActionMock = vi.fn();
const selectTargetRoleActionMock = vi.fn();
const getAvailableRolesMock = vi.fn();
const getMyLearningPathActionMock = vi.fn();
const getRoadmapMock = vi.fn();
const listActiveSkillsActionMock = vi.fn();
const confirmUserSkillMock = vi.fn();
const dismissUserSkillMock = vi.fn();
const addManualUserSkillMock = vi.fn();
const triggerSkillRebuildMock = vi.fn();
const getGithubReposDetailActionMock = vi.fn();
const syncGithubReposActionMock = vi.fn();
const disconnectGithubActionMock = vi.fn();

vi.mock('@/app/actions/roleActions', () => ({
  getCareerBootstrapAction: () => getCareerBootstrapActionMock(),
  getMyReadinessAction: () => getMyReadinessActionMock(),
  selectTargetRoleAction: (args: unknown) => selectTargetRoleActionMock(args),
  getAvailableRoles: () => getAvailableRolesMock(),
}));

vi.mock('@/app/actions/learningActions', () => ({
  getMyLearningPathAction: () => getMyLearningPathActionMock(),
}));

vi.mock('@/app/actions/roadmapActions', () => ({
  getRoadmap: () => getRoadmapMock(),
}));

vi.mock('@/app/actions/skillActions', () => ({
  listActiveSkillsAction: () => listActiveSkillsActionMock(),
  confirmUserSkill: (args: unknown) => confirmUserSkillMock(args),
  dismissUserSkill: (args: unknown) => dismissUserSkillMock(args),
  addManualUserSkill: (args: unknown) => addManualUserSkillMock(args),
  triggerSkillRebuild: () => triggerSkillRebuildMock(),
}));

vi.mock('@/app/actions/githubActions', () => ({
  getGithubReposDetailAction: () => getGithubReposDetailActionMock(),
  syncGithubReposAction: () => syncGithubReposActionMock(),
  disconnectGithubAction: () => disconnectGithubActionMock(),
}));

const { mockPrismaExport, mockGetSupabaseExport } = vi.hoisted(() => ({
  mockPrismaExport: {
    user: { findUnique: vi.fn() },
  },
  mockGetSupabaseExport: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: mockPrismaExport }));
vi.mock('@/lib/supabase/server', () => ({ getSupabaseUser: mockGetSupabaseExport }));

import CareerScorePage from '@/app/dashboard/career/page';
import GitHubAnalyticsPage from '@/app/dashboard/github/page';
import { GET as exportGet } from '@/app/api/settings/export/route';

describe('Phase G: Career, Learning, GitHub, and Export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPilotDataCache();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders Career role skill map, have/weak/missing lists, role switcher, learning path, and skill confirm/dismiss', async () => {
    getCareerBootstrapActionMock.mockResolvedValue({
      assessment: {
        roleId: 'r1',
        roleName: 'Track One',
        readiness: { total: 64, skillsScore: 70, projectsScore: 50, consistencyScore: 75 },
        gap: {
          have: [{ skillId: 's1', slug: 's1', name: 'Known Tool', weight: 10, isCore: true, confidence: 0.9 }],
          weak: [{ skillId: 's2', slug: 's2', name: 'Weak Tool', weight: 8, isCore: false, confidence: 0.4 }],
          missing: [{ skillId: 's3', slug: 's3', name: 'Gap Tool', weight: 12, isCore: true, confidence: 0 }],
        },
        currentStreak: 4,
        longestStreak: 7,
      },
      roles: [
        { id: 'r1', slug: 'track-one', name: 'Track One', description: null },
        { id: 'r2', slug: 'track-two', name: 'Track Two', description: null },
      ],
      roadmap: { status: 'READY' },
      learningPath: {
        items: [
          {
            skillId: 's3',
            name: 'Gap Tool',
            gapStatus: 'MISSING',
            videos: [],
            statusMessage: null,
          },
        ],
      },
      catalogSkills: [{ id: 's4', slug: 's4', name: 'Extra Tool', category: 'Core' }],
      userSkills: [
        {
          skillId: 's1',
          slug: 's1',
          name: 'Known Tool',
          category: 'Core',
          source: 'RESUME',
          confidence: 0.7,
          needsConfirmation: true,
          dismissed: false,
          evidenceSummary: 'found in: resume',
        },
      ],
    });
    selectTargetRoleActionMock.mockResolvedValue({ success: true });
    confirmUserSkillMock.mockResolvedValue({ success: true });
    dismissUserSkillMock.mockResolvedValue({ success: true });

    render(<CareerScorePage />);

    await waitFor(() => {
      expect(screen.getByText('Role Skill Map')).toBeInTheDocument();
    });

    expect(screen.getByText('Have (1)')).toBeInTheDocument();
    expect(screen.getByText('Weak (1)')).toBeInTheDocument();
    expect(screen.getByText('Missing (1)')).toBeInTheDocument();
    expect(screen.getByText('no videos yet')).toBeInTheDocument();
    expect(screen.getByText('found in: resume')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Known Tool/i }));
    await waitFor(() => {
      expect(confirmUserSkillMock).toHaveBeenCalledWith({ skillId: 's1' });
    });

    fireEvent.change(screen.getByLabelText(/Target Career Role/i), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('button', { name: /Switch Role/i }));
    await waitFor(() => {
      expect(selectTargetRoleActionMock).toHaveBeenCalledWith({ role: 'r2' });
    });
  });

  it('renders cleanly for a brand-new empty account with zero skills, no repo, and no roadmap', async () => {
    getCareerBootstrapActionMock.mockResolvedValue({
      assessment: {
        roleId: 'r-empty',
        roleName: 'Backend Developer',
        readiness: { total: 0, skillsScore: 0, projectsScore: 0, consistencyScore: 0 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 0,
        longestStreak: 0,
      },
      roles: [{ id: 'r-empty', slug: 'backend', name: 'Backend Developer', description: null }],
      roadmap: null,
      learningPath: { roleSlug: 'backend', roleName: 'Backend Developer', items: [] },
      catalogSkills: [],
      userSkills: [],
      sectionErrors: {},
    });

    render(<CareerScorePage />);

    await waitFor(() => {
      expect(screen.getByText('AI Career Readiness Cockpit')).toBeInTheDocument();
    });

    expect(screen.getByText('Have (0)')).toBeInTheDocument();
    expect(screen.getByText('No gap learning items right now.')).toBeInTheDocument();
    expect(
      screen.getByText(/No skills recorded yet\. Upload a resume, connect GitHub, or add skills above\./i),
    ).toBeInTheDocument();
  });

  it('isolates learning path failure with section Retry without crashing the rest of Career page', async () => {
    getCareerBootstrapActionMock.mockResolvedValue({
      assessment: {
        roleId: 'r1',
        roleName: 'Track One',
        readiness: { total: 55, skillsScore: 60, projectsScore: 50, consistencyScore: 40 },
        gap: {
          have: [{ skillId: 's1', slug: 's1', name: 'Known Tool', weight: 10, isCore: true, confidence: 0.9 }],
          weak: [],
          missing: [{ skillId: 's3', slug: 's3', name: 'Gap Tool', weight: 12, isCore: true, confidence: 0 }],
        },
        currentStreak: 2,
        longestStreak: 3,
      },
      roles: [{ id: 'r1', slug: 'track-one', name: 'Track One', description: null }],
      roadmap: { status: 'READY' },
      learningPath: null,
      catalogSkills: [],
      userSkills: [],
      sectionErrors: {
        learningPath: 'Unable to load learning path right now.',
      },
    });
    getMyLearningPathActionMock.mockResolvedValue({
      roleSlug: 'track-one',
      roleName: 'Track One',
      items: [
        {
          skillId: 's3',
          slug: 's3',
          name: 'Recovered Gap Video',
          weight: 12,
          isCore: true,
          gapStatus: 'MISSING',
          confidence: 0,
          videos: [],
          statusMessage: 'no videos yet',
          queuedForFetch: true,
        },
      ],
    });

    render(<CareerScorePage />);

    await waitFor(() => {
      expect(screen.getByText('Unable to load learning path right now.')).toBeInTheDocument();
    });

    expect(screen.getByText('Role Skill Map')).toBeInTheDocument();
    expect(screen.getByText('Have (1)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));

    await waitFor(() => {
      expect(getMyLearningPathActionMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Recovered Gap Video')).toBeInTheDocument();
    });
  });

  it('renders a choose-your-role banner on Career Score when saved dream role is missing or stale', async () => {
    getCareerBootstrapActionMock.mockResolvedValue({
      assessment: null,
      noValidDreamRole: true,
      roles: [{ id: 'r1', slug: 'track-one', name: 'Track One', description: null }],
      roadmap: null,
      learningPath: null,
      catalogSkills: [],
      userSkills: [],
      sectionErrors: {},
    });

    render(<CareerScorePage />);

    await waitFor(() => {
      expect(screen.getByText(/No valid dream role selected/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Choose Role/i })).toBeInTheDocument();
  });

  it('renders GitHub connected repos with linked project, sync, and disconnect', async () => {
    getGithubReposDetailActionMock.mockResolvedValue({
      connected: true,
      username: 'octocat-dev',
      connectedAt: '2026-11-28T00:00:00.000Z',
      lastSyncAt: '2026-11-29T12:00:00.000Z',
      overallScore: 82,
      repos: [
        {
          repoFullName: 'octocat-dev/service-alpha',
          languages: { TypeScript: 4000 },
          topics: ['api', 'cli'],
          fetchedAt: '2026-11-29T12:00:00.000Z',
          linkedProject: { id: 'up-9', title: 'Alpha Service Build' },
        },
      ],
      languages: [{ name: 'TypeScript', bytes: 4000, sharePct: 100 }],
      activityDays: [{ date: '2026-11-29', commits: 5, milestones: 1 }],
    });
    syncGithubReposActionMock.mockResolvedValue({ connected: true, scannedRepos: 1 });
    disconnectGithubActionMock.mockResolvedValue({ success: true });

    render(<GitHubAnalyticsPage />);

    await waitFor(() => {
      expect(screen.getByText('octocat-dev/service-alpha')).toBeInTheDocument();
    });

    expect(screen.getByText('Linked: Alpha Service Build')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Sync now/i }));
    await waitFor(() => expect(syncGithubReposActionMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Disconnect/i }));
    await waitFor(() => expect(disconnectGithubActionMock).toHaveBeenCalledTimes(1));
  });

  it('exports authenticated user v2 tables cleanly without tokens or internal ids', async () => {
    mockGetSupabaseExport.mockResolvedValue({ id: 'auth-u1' });
    mockPrismaExport.user.findUnique.mockResolvedValue({
      id: 'secret-db-id',
      fullName: 'Ada Lovelace',
      username: 'ada',
      email: 'ada@example.com',
      imageUrl: null,
      dreamRole: 'Systems Track',
      weeklyHours: 10,
      timezone: 'UTC',
      githubUrl: null,
      linkedinUrl: null,
      linkedinText: null,
      portfolioPublic: true,
      onboardingCompleted: true,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      targetRoleId: 'r-systems',
      resumeProfile: null,
      userSkills: [],
      userRoadmaps: [],
      activityDays: [],
      readinessSnapshots: [],
      aiMessages: [],
    });

    const res = await exportGet();
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text());
    expect(body.id).toBeUndefined();
    expect(body.authId).toBeUndefined();
    expect(body.fullName).toBe('Ada Lovelace');
    expect(Array.isArray(body.userSkills)).toBe(true);
    expect(Array.isArray(body.userRoadmaps)).toBe(true);
    expect(Array.isArray(body.aiMessages)).toBe(true);
  });
});
