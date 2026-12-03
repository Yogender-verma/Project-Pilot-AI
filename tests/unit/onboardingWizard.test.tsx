import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { validateOnboardingStep } from '@/lib/onboarding/schemas';
import { useAppStore } from '@/store/useAppStore';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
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
  },
}));

const getOnboardingBootstrapActionMock = vi.fn();
const saveOnboardingProfileActionMock = vi.fn();
const confirmUserSkillMock = vi.fn();
const dismissUserSkillMock = vi.fn();
const addManualUserSkillMock = vi.fn();

vi.mock('@/app/actions/skillActions', () => ({
  confirmUserSkill: (args: unknown) => confirmUserSkillMock(args),
  dismissUserSkill: (args: unknown) => dismissUserSkillMock(args),
  addManualUserSkill: (args: unknown) => addManualUserSkillMock(args),
}));

vi.mock('@/app/actions/onboardingActions', () => ({
  getOnboardingBootstrapAction: () => getOnboardingBootstrapActionMock(),
  saveOnboardingProfileAction: (args: unknown) => saveOnboardingProfileActionMock(args),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      linkIdentity: vi.fn().mockResolvedValue({ error: null }),
    },
  }),
}));

import OnboardingPage from '@/app/onboarding/page';

describe('Phase D: Onboarding schemas & 8-step wizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().resetOnboarding();

    getOnboardingBootstrapActionMock.mockResolvedValue({
      shell: {
        id: 'user-1',
        fullName: '',
        username: null,
        email: 'learner@example.com',
        imageUrl: null,
        dreamRole: null,
        targetRoleId: null,
        targetRoleSlug: null,
        targetRoleName: null,
        weeklyHours: 10,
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
      },
      roles: [
        {
          id: 'role-track-1',
          slug: 'track-one',
          name: 'Systems Track Role',
          description: 'Focuses on service architecture',
        },
      ],
      skills: [
        { id: 'skill-a', slug: 'alpha-tool', name: 'Alpha Tool', category: 'Core' },
        { id: 'skill-b', slug: 'beta-tool', name: 'Beta Tool', category: 'Core' },
      ],
      skillGroups: [
        {
          category: 'Core',
          skills: [
            { id: 'skill-a', slug: 'alpha-tool', name: 'Alpha Tool', category: 'Core' },
            { id: 'skill-b', slug: 'beta-tool', name: 'Beta Tool', category: 'Core' },
          ],
        },
      ],
      resumePath: null,
      resumeProfile: null,
    });

    saveOnboardingProfileActionMock.mockResolvedValue({
      success: true,
      roleId: 'role-track-1',
      onboardingCompleted: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('validates onboarding steps cleanly with Zod', () => {
    const base = {
      fullName: 'Alex Rivera',
      manualSkillIds: ['skill-a'],
      targetRoleId: 'role-track-1',
      githubUrl: '',
      linkedinUrl: '',
      weeklyHours: 12,
    };

    expect(validateOnboardingStep(1, { ...base, fullName: 'A' }).valid).toBe(false);
    expect(validateOnboardingStep(1, base).valid).toBe(true);
    expect(validateOnboardingStep(3, { ...base, targetRoleId: '' }).valid).toBe(false);
    expect(validateOnboardingStep(5, { ...base, githubUrl: 'not-a-url' }).valid).toBe(false);
    expect(validateOnboardingStep(5, { ...base, githubUrl: '' }).valid).toBe(true);
    expect(validateOnboardingStep(6, { ...base, linkedinUrl: 'not-a-url' }).valid).toBe(false);
    expect(validateOnboardingStep(6, { ...base, linkedinUrl: 'https://linkedin.com/in/alex' }).valid).toBe(true);
    expect(validateOnboardingStep(7, { ...base, weeklyHours: 0 }).valid).toBe(false);
    expect(validateOnboardingStep(7, { ...base, weeklyHours: 169 }).valid).toBe(false);
    expect(validateOnboardingStep(7, base).valid).toBe(true);
  });

  it('preserves state when navigating Back and validates Step 1 before advancing without a handle', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({}),
      }),
    );

    render(<OnboardingPage />);

    await waitFor(() => {
      expect(screen.getByText('Personal Information')).toBeInTheDocument();
    });
    expect(screen.queryByPlaceholderText('your-handle')).toBeNull();

    // Empty Full Name triggers Zod error and stays on Step 1
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    expect(screen.getByText('Full name must be at least 2 characters.')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 8')).toBeInTheDocument();

    // Fill Step 1 and advance to Step 2
    fireEvent.change(screen.getByPlaceholderText('Your full name'), {
      target: { value: 'Alex Rivera' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));

    await waitFor(() => {
      expect(screen.getByText('Step 2 of 8')).toBeInTheDocument();
    });

    // Select a DB-backed catalog skill
    fireEvent.click(screen.getByRole('button', { name: /Alpha Tool/i }));

    // Go Back to Step 1 and verify fullName was preserved
    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    await waitFor(() => {
      expect(screen.getByText('Step 1 of 8')).toBeInTheDocument();
    });
    expect((screen.getByPlaceholderText('Your full name') as HTMLInputElement).value).toBe(
      'Alex Rivera',
    );
  });

  it('supports editable parsed resume saving on Step 4 and final roadmap generation on Step 8', async () => {
    const baseBootstrap = await getOnboardingBootstrapActionMock();
    getOnboardingBootstrapActionMock.mockResolvedValueOnce({
      ...baseBootstrap,
      resumePath: 'user-1/resume.pdf',
      resumeProfile: {
        status: 'READY',
        error: null,
        parsedJson: {
          contact: { name: 'Alex Rivera', email: 'alex@example.com', phone: '', location: '' },
          education: [],
          experience: [{ company: 'Acme Labs', role: 'Engineer', period: '2024', highlights: [] }],
          projects: [],
          skills: ['Alpha Tool'],
          links: [],
        },
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/resumes') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            path: 'user-1/resume.pdf',
            resumeProfile: {
              status: 'READY',
              error: null,
              parsedJson: {
                contact: { name: 'Alex Rivera', email: 'alex@example.com', phone: '', location: '' },
                education: [],
                experience: [{ company: 'Acme Labs', role: 'Engineer', period: '2024', highlights: [] }],
                projects: [],
                skills: ['Alpha Tool'],
                links: [],
              },
            },
          }),
        };
      }
      if (url === '/api/resumes/parse' && init?.method === 'PATCH') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'READY',
            parsedJson: JSON.parse(String(init.body)).parsedJson,
          }),
        };
      }
      if (url === '/api/skills') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            skills: [
              {
                skillId: 'skill-a',
                slug: 'alpha-tool',
                name: 'Alpha Tool',
                category: 'Core',
                source: 'RESUME',
                confidence: 0.75,
                needsConfirmation: true,
                dismissed: false,
                evidenceSummary: 'found in: resume',
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // Pre-populate draft on Step 4 so we can directly inspect editable form and finish
    useAppStore.getState().setOnboardingField('fullName', 'Alex Rivera');
    useAppStore.getState().setOnboardingField('targetRoleId', 'role-track-1');
    useAppStore.getState().setOnboardingField('dreamRole', 'Systems Track Role');
    useAppStore.getState().setOnboardingStep(4);

    render(<OnboardingPage />);

    await waitFor(() => {
      expect(screen.getByText('Parsed Resume (Editable)')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Edits/i }));
    await waitFor(() => {
      expect(screen.getByText('Saved edits and updated detected skills.')).toBeInTheDocument();
    });

    // Step 4 -> Step 5 (GitHub skip) -> Step 6 (LinkedIn skip, no summary/portfolio) -> Step 7 -> Step 8
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    await waitFor(() => expect(screen.getByText('Step 5 of 8')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));
    await waitFor(() => expect(screen.getByText('Step 6 of 8')).toBeInTheDocument());
    expect(screen.queryByLabelText(/LinkedIn summary/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));
    await waitFor(() => expect(screen.getByText('Step 7 of 8')).toBeInTheDocument());
    expect(screen.queryByText(/^Portfolio\b/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));

    await waitFor(() => expect(screen.getByText('Step 8 of 8')).toBeInTheDocument());
    await waitFor(() => {
      expect(screen.getByText('found in: resume')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Generate my roadmap/i }));
    await waitFor(() => {
      expect(saveOnboardingProfileActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          fullName: 'Alex Rivera',
          targetRoleId: 'role-track-1',
          weeklyHours: 10,
          completeOnboarding: true,
        }),
      );
      expect(pushMock).toHaveBeenCalledWith('/dashboard/roadmaps');
    });
  });

  it('shows an error card with a retry button when initial bootstrap fails', async () => {
    const validBootstrap = await getOnboardingBootstrapActionMock();
    getOnboardingBootstrapActionMock.mockReset();
    getOnboardingBootstrapActionMock
      .mockRejectedValueOnce(new Error('Network error during onboarding load'))
      .mockResolvedValueOnce(validBootstrap);

    render(<OnboardingPage />);

    await waitFor(() => {
      expect(screen.getByText('Unable to Load Onboarding')).toBeInTheDocument();
      expect(screen.getByText('Network error during onboarding load')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText('Step 1 of 8')).toBeInTheDocument();
    });
  });
});
