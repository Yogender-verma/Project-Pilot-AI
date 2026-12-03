import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { clearPilotDataCache } from '@/hooks/usePilotData';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) =>
    React.createElement('img', { src: String(props.src || ''), alt: String(props.alt || '') }),
}));

vi.mock('@/lib/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'dark', setTheme: vi.fn() }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: vi.fn().mockResolvedValue({ error: null }) } }),
}));

const getSettingsBootstrapActionMock = vi.fn();
const selectTargetRoleActionMock = vi.fn();
const getRoadmapMock = vi.fn();

vi.mock('@/app/actions/userActions', () => ({
  getSettingsBootstrapAction: () => getSettingsBootstrapActionMock(),
  updateAccountSettingsAction: vi.fn().mockResolvedValue({ success: true }),
  updateProfileAvatarAction: vi.fn().mockResolvedValue({ success: true }),
  softDeleteAccountAction: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/app/actions/roleActions', () => ({
  selectTargetRoleAction: (input: unknown) => selectTargetRoleActionMock(input),
}));

vi.mock('@/app/actions/roadmapActions', () => ({
  getRoadmap: () => getRoadmapMock(),
}));

vi.mock('@/app/actions/githubActions', () => ({
  syncGithubReposAction: vi.fn().mockResolvedValue({ success: true }),
  disconnectGithubAction: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/app/actions/skillActions', () => ({
  addManualUserSkill: vi.fn().mockResolvedValue({ success: true }),
  confirmUserSkill: vi.fn().mockResolvedValue({ success: true }),
  dismissUserSkill: vi.fn().mockResolvedValue({ success: true }),
  triggerSkillRebuild: vi.fn().mockResolvedValue({}),
}));

import SettingsPage from '@/components/dashboard/SettingsPageClient';

describe('Settings Parts 2 & 4: LinkedIn relabel & Dream role switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPilotDataCache();
    getRoadmapMock.mockResolvedValue({ success: true, roadmap: null });
    getSettingsBootstrapActionMock.mockResolvedValue({
      shell: {
        id: 'u1',
        fullName: 'Ada Lovelace',
        username: 'ada',
        email: 'ada@example.com',
        imageUrl: null,
        dreamRole: 'Backend Developer',
        targetRoleId: 'r1',
        targetRoleSlug: 'backend',
        targetRoleName: 'Backend Developer',
        weeklyHours: 10,
        githubUrl: '',
        linkedinUrl: 'https://linkedin.com/in/ada',
        linkedinText: 'Built distributed compilers',
        timezone: 'UTC',
        onboardingCompleted: true,
        portfolioPublic: false,
        deletedAt: null,
        hasGithub: false,
        githubUsername: null,
        resumeStatus: null,
        roadmapStatus: 'READY',
        readinessTotal: 42,
      },
      catalog: { skills: [], groups: [] },
      roles: [
        { id: 'r1', slug: 'backend', name: 'Backend Developer', description: '' },
        { id: 'r2', slug: 'fullstack', name: 'Full-Stack Developer', description: '' },
      ],
      skills: [],
      roadmapSummaries: [
        {
          id: 'rm-1',
          roleId: 'r1',
          roleSlug: 'backend',
          roleName: 'Backend Developer',
          status: 'READY',
          isCurrent: true,
          generatedAt: '2026-01-01T00:00:00.000Z',
          projectCount: 9,
          completedProjects: 2,
          completedMilestones: 5,
          totalMilestones: 36,
          projects: [],
        },
        {
          id: 'rm-2',
          roleId: 'r2',
          roleSlug: 'fullstack',
          roleName: 'Full-Stack Developer',
          status: 'READY',
          isCurrent: false,
          generatedAt: '2026-01-01T00:00:00.000Z',
          projectCount: 9,
          completedProjects: 1,
          completedMilestones: 3,
          totalMilestones: 36,
          projects: [
            {
              id: 'up-arch-1',
              level: 'EASY',
              rank: 1,
              title: 'Task Tracker API',
              progressPct: 100,
              completedMilestones: 4,
              totalMilestones: 4,
            },
          ],
        },
      ],
      resumePath: null,
      resumeProfile: null,
      portfolioPdfPath: null,
      portfolioProfile: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('hides removed handle, timezone, LinkedIn summary, public toggle, and portfolio section while keeping core profile fields', async () => {
    expect(
      fs.existsSync(path.join(process.cwd(), 'app/api/onboarding/linkedin-pdf/route.ts')),
    ).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), 'lib/pdf.ts'))).toBe(true);

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Ada Lovelace')).toBeInTheDocument();
      expect(screen.getByDisplayValue('https://linkedin.com/in/ada')).toBeInTheDocument();
      expect(screen.getByLabelText(/Weekly Study Hours/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Save Avatar/i })).toBeInTheDocument();
    });

    expect(screen.queryByLabelText(/Public Handle/i)).toBeNull();
    expect(screen.queryByLabelText(/Timezone/i)).toBeNull();
    expect(screen.queryByLabelText(/LinkedIn summary/i)).toBeNull();
    expect(screen.queryByText(/Public Portfolio/i)).toBeNull();
    expect(screen.queryByText(/Portfolio \(optional\)/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Upload LinkedIn PDF/i })).toBeNull();
    expect(screen.queryByText(/^Appearance$/i)).toBeNull();
    expect(screen.queryByLabelText(/^Accent /i)).toBeNull();
  });

  it('shows Dream role switcher, confirmation dialog, before/after readiness score, and archived roadmap viewer', async () => {
    selectTargetRoleActionMock.mockResolvedValue({
      success: true,
      cached: true,
      roadmapStatus: 'READY',
      beforeReadiness: 42,
      afterReadiness: 57,
      assessment: {
        roleId: 'r2',
        roleSlug: 'fullstack',
        roleName: 'Full-Stack Developer',
        readiness: { total: 57, skillsScore: 60, projectsScore: 50, consistencyScore: 40 },
        gap: { have: [], weak: [], missing: [] },
        currentStreak: 2,
        longestStreak: 5,
      },
    });

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.getByLabelText('Dream role')).toBeInTheDocument();
    });

    // Expand archived roadmap preview
    fireEvent.click(screen.getByRole('button', { name: /View Archived/i }));
    expect(screen.getByText('Task Tracker API')).toBeInTheDocument();

    // Select another role and open confirmation dialog
    fireEvent.change(screen.getByLabelText('Dream role'), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('button', { name: /Change Dream Role/i }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Confirm Dream Role Change/i)).toBeInTheDocument();
    expect(screen.getByText(/safely archived and will not be deleted/i)).toBeInTheDocument();

    // Confirm role change
    fireEvent.click(screen.getByRole('button', { name: /Switch Role Instantly/i }));

    await waitFor(() => {
      expect(selectTargetRoleActionMock).toHaveBeenCalledWith({ role: 'r2' });
      expect(screen.getByText(/Before: 42%/i)).toBeInTheDocument();
      expect(screen.getByText(/After: 57%/i)).toBeInTheDocument();
    });
  });
});
