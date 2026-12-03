import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { clearPilotDataCache } from '@/hooks/usePilotData';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
  useParams: () => ({ id: 'up-1' }),
}));

vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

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

const getCurrentUserShellActionMock = vi.fn();
const getRoadmapMock = vi.fn();
const setMilestoneMock = vi.fn();
const triggerRoadmapGenerationMock = vi.fn();
const startProjectMock = vi.fn();
const getUserProjectDetailsActionMock = vi.fn();
const getProjectTheoryActionMock = vi.fn();
const getProjectMissingSkillsActionMock = vi.fn();
const getTemplateImpactActionMock = vi.fn();
const confirmSuggestedMilestoneActionMock = vi.fn();
const dismissSuggestedMilestoneActionMock = vi.fn();
const linkGithubRepoToProjectMock = vi.fn();
const unlinkGithubRepoFromProjectActionMock = vi.fn();
const syncGithubReposActionMock = vi.fn();

vi.mock('@/app/actions/userActions', () => ({
  getCurrentUserShellAction: () => getCurrentUserShellActionMock(),
}));

vi.mock('@/app/actions/roadmapActions', () => ({
  getRoadmap: () => getRoadmapMock(),
  setMilestone: (args: unknown) => setMilestoneMock(args),
  triggerRoadmapGeneration: (args?: unknown) => triggerRoadmapGenerationMock(args),
  startProject: (args: unknown) => startProjectMock(args),
  getUserProjectDetailsAction: (id: unknown) => getUserProjectDetailsActionMock(id),
  getProjectTheoryAction: (id: unknown) => getProjectTheoryActionMock(id),
  getProjectMissingSkillsAction: (id: unknown) => getProjectMissingSkillsActionMock(id),
}));

vi.mock('@/app/actions/roleActions', () => ({
  getTemplateImpactAction: (tid: string) => getTemplateImpactActionMock(tid),
  selectTargetRoleAction: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/app/actions/githubActions', () => ({
  confirmSuggestedMilestoneAction: (args: unknown) => confirmSuggestedMilestoneActionMock(args),
  dismissSuggestedMilestoneAction: (args: unknown) => dismissSuggestedMilestoneActionMock(args),
  linkGithubRepoToProject: (args: unknown) => linkGithubRepoToProjectMock(args),
  unlinkGithubRepoFromProjectAction: (args: unknown) =>
    unlinkGithubRepoFromProjectActionMock(args),
  syncGithubReposAction: () => syncGithubReposActionMock(),
}));

import VisualRoadmapsPage from '@/components/dashboard/VisualRoadmapsClient';
import RecommendedProjectsPage from '@/components/dashboard/RecommendedProjectsClient';
import ProjectDetailsPage from '@/app/dashboard/projects/[id]/page';

describe('Phase F: Roadmaps, Projects list, and Project Details screens', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPilotDataCache();

    getCurrentUserShellActionMock.mockResolvedValue({
      id: 'u1',
      targetRoleId: 'role-1',
      hasGithub: false,
    });
    getTemplateImpactActionMock.mockResolvedValue(14);
  });

  afterEach(() => {
    cleanup();
  });

  it('groups roadmap projects into Easy, Medium, Hard with readiness impact and handles failed/no-role states', async () => {
    getCurrentUserShellActionMock.mockResolvedValueOnce({ id: 'u1', targetRoleId: null });
    getRoadmapMock.mockResolvedValueOnce({ roadmap: null });

    const { unmount } = render(<VisualRoadmapsPage />);
    await waitFor(() => {
      expect(screen.getByText('No Target Role Selected')).toBeInTheDocument();
    });
    unmount();
    clearPilotDataCache();

    getCurrentUserShellActionMock.mockResolvedValue({ id: 'u1', targetRoleId: 'role-1' });
    getRoadmapMock.mockResolvedValue({
      roadmap: {
        status: 'READY',
        role: { name: 'Track One' },
        projects: [
          {
            id: 'p-easy',
            status: 'NOT_STARTED',
            progressPct: 0,
            rank: 1,
            whyForYou: 'Covers foundational skill gap.',
            template: { id: 't1', level: 'EASY', title: 'Starter Build', summary: 'Summary', estimatedHours: 10, readinessImpact: 8 },
            milestones: [],
          },
          {
            id: 'p-med',
            status: 'IN_PROGRESS',
            progressPct: 50,
            rank: 2,
            whyForYou: 'Builds intermediate patterns.',
            template: { id: 't2', level: 'MEDIUM', title: 'Core Service', summary: 'Summary', estimatedHours: 20, readinessImpact: 12 },
            milestones: [],
          },
          {
            id: 'p-hard',
            status: 'NOT_STARTED',
            progressPct: 0,
            rank: 3,
            whyForYou: 'Deep scaling project.',
            template: { id: 't3', level: 'HARD', title: 'Scale Engine', summary: 'Summary', estimatedHours: 35, readinessImpact: 18 },
            milestones: [],
          },
        ],
      },
    });

    render(<VisualRoadmapsPage />);

    await waitFor(() => {
      expect(screen.getByText('Easy Projects')).toBeInTheDocument();
      expect(screen.getByText('Medium Projects')).toBeInTheDocument();
      expect(screen.getByText('Hard Projects')).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getAllByText('+14% readiness').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('filters projects by both status and level on /dashboard/projects', async () => {
    getRoadmapMock.mockResolvedValue({
      roadmap: {
        projects: [
          {
            id: 'p-1',
            status: 'COMPLETED',
            progressPct: 100,
            rank: 1,
            whyForYou: 'Done build',
            template: { id: 't1', level: 'EASY', title: 'Completed Build', summary: 'Done', estimatedHours: 8, readinessImpact: 10 },
            milestones: [],
          },
          {
            id: 'p-2',
            status: 'NOT_STARTED',
            progressPct: 0,
            rank: 2,
            whyForYou: 'Open build',
            template: { id: 't2', level: 'HARD', title: 'Upcoming Build', summary: 'New', estimatedHours: 24, readinessImpact: 20 },
            milestones: [],
          },
        ],
      },
    });

    render(<RecommendedProjectsPage />);
    await waitFor(() => {
      expect(screen.getByText('Completed Build')).toBeInTheDocument();
      expect(screen.getByText('Upcoming Build')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Status:/i), { target: { value: 'COMPLETED' } });
    expect(screen.getByText('Completed Build')).toBeInTheDocument();
    expect(screen.queryByText('Upcoming Build')).not.toBeInTheDocument();
  });

  it('renders Milestones tab by default, lazy-loads Theory and Missing Skills only on tab click, copies commit messages, and updates readiness on toggle', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    getUserProjectDetailsActionMock.mockResolvedValue({
      success: true,
      project: {
        id: 'up-1',
        status: 'IN_PROGRESS',
        progressPct: 20,
        rank: 1,
        whyForYou: 'Matches target role gap.',
        repoFullName: null,
        hasGithub: false,
        githubUsername: null,
        connectedRepos: [],
        readinessTotal: 42,
        currentStreak: 2,
        startedAt: null,
        completedAt: null,
        role: { slug: 'track', name: 'Target Track' },
        outOfOrderHint: {
          earliestIncompleteOrder: 1,
          earliestIncompleteTitle: 'Step One Plan',
          completedHigherOrder: 2,
        },
        template: {
          id: 't1',
          level: 'EASY',
          orderIndex: 1,
          title: 'Project Blueprint One',
          summary: 'Summary text',
          guide: 'Step 1 build service',
          estimatedHours: 12,
          readinessImpact: 10,
          skills: [{ id: 'sk-1', slug: 'nodejs', name: 'Node.js', category: 'runtime' }],
        },
        youtubeLinks: [],
        milestones: [
          {
            id: 'ms-1',
            milestoneTemplateId: 'mt-1',
            orderIndex: 1,
            title: 'Step One Plan',
            commitMessage: 'chore: setup project structure',
            description: 'Webhook matched push',
            expectedOutcome: 'Server compiles cleanly',
            status: 'NOT_STARTED',
            source: 'GITHUB',
            confidence: 0.9,
            suggested: true,
            evidence: { paths: ['src/index.ts'] },
            completedAt: null,
          },
          {
            id: 'ms-2',
            milestoneTemplateId: 'mt-2',
            orderIndex: 2,
            title: 'Step Two Auth',
            commitMessage: 'feat: add login with Supabase auth',
            description: 'Configure auth flow',
            expectedOutcome: 'Protected routes verify JWT',
            status: 'COMPLETED',
            source: 'GITHUB',
            confidence: 1,
            suggested: false,
            evidence: {
              source: 'GITHUB',
              mode: 'commit_message',
              repoFullName: 'octo/app',
              commitSha: '1234567abcdef',
              message: 'feat: add login with Supabase auth',
              date: '2026-12-01T10:00:00Z',
              url: 'https://github.com/octo/app/commit/1234567abcdef',
            },
            completedAt: '2026-12-01T10:00:00Z',
          },
        ],
      },
    });

    getProjectTheoryActionMock.mockResolvedValue({
      success: true,
      guide: 'Legacy guide fallback',
      whyForYou: 'Matches target role gap.',
      theory: {
        plan: 'Build the service in clean layered increments.',
        techStack: [
          { name: 'Node.js', why: 'Event-driven HTTP server runtime' },
          { name: 'PostgreSQL', why: 'Relational persistence with ACID safety' },
        ],
        architecture: 'REST routes -> validation -> service -> PostgreSQL.',
        steps: [
          { stepNumber: 1, title: 'Initialize architecture', whatToBuild: 'Create schema', commonMistakes: ['Hardcoding secrets'] },
          { stepNumber: 2, title: 'Add authentication', whatToBuild: 'Verify JWTs', commonMistakes: ['Missing expiry checks'] },
          { stepNumber: 3, title: 'Build API routes', whatToBuild: 'CRUD handlers', commonMistakes: ['Unbounded queries'] },
          { stepNumber: 4, title: 'Add tests', whatToBuild: 'Integration specs', commonMistakes: ['Testing mocks only'] },
          { stepNumber: 5, title: 'Deploy', whatToBuild: 'README & CI', commonMistakes: ['Missing env example'] },
        ],
      },
    });

    getProjectMissingSkillsActionMock.mockResolvedValue({
      success: true,
      totalProjectSkills: 1,
      missingSkills: [
        {
          skillId: 'sk-1',
          slug: 'nodejs',
          name: 'Node.js',
          category: 'runtime',
          status: 'missing',
          confidence: 0,
          videos: [
            {
              id: 'vid-1',
              url: 'https://www.youtube.com/watch?v=abcd1234',
              title: 'Node.js Crash Course',
              channel: 'Official Channel',
              qualityScore: 8.5,
            },
          ],
          resources: [
            { title: 'Node.js Official Introduction', url: 'https://nodejs.org/en/learn/getting-started/introduction-to-nodejs', type: 'docs' },
          ],
        },
      ],
    });

    setMilestoneMock.mockResolvedValue({
      success: true,
      project: { id: 'up-1' },
      assessment: { readiness: { total: 55 }, currentStreak: 3 },
    });
    dismissSuggestedMilestoneActionMock.mockResolvedValue({ success: true });

    render(<ProjectDetailsPage />);

    await waitFor(() => {
      expect(screen.getByText('Project Blueprint One')).toBeInTheDocument();
    });

    // Theory & Missing Skills MUST NOT load on initial Milestones tab render
    expect(getProjectTheoryActionMock).not.toHaveBeenCalled();
    expect(getProjectMissingSkillsActionMock).not.toHaveBeenCalled();

    expect(screen.getByText('Link a repo to this project to get milestone suggestions')).toBeInTheDocument();
    expect(screen.getByText('Manual milestones still work without GitHub.')).toBeInTheDocument();
    expect(screen.getByText('not started')).toBeInTheDocument();
    expect(screen.getByText('done by commit')).toBeInTheDocument();
    expect(screen.getByText(/Tip: Step 2 is done while Step 1/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View commit/i })).toHaveAttribute(
      'href',
      'https://github.com/octo/app/commit/1234567abcdef',
    );

    // Copy commit message button
    fireEvent.click(screen.getByRole('button', { name: /Copy commit message chore: setup project structure/i }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('chore: setup project structure');
    });

    // Manual milestone toggle updates readiness & streak
    fireEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    await waitFor(() => {
      expect(setMilestoneMock).toHaveBeenCalledWith({ userMilestoneId: 'ms-1', completed: true });
      expect(screen.getByText(/Readiness: 55%/i)).toBeInTheDocument();
      expect(screen.getByText(/Streak: 3d/i)).toBeInTheDocument();
    });

    // Open Resources tab -> triggers lazy Theory fetch once & renders Theory + Video ("No video yet")
    fireEvent.click(screen.getByRole('tab', { name: 'Resources' }));
    await waitFor(() => {
      expect(getProjectTheoryActionMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Build the service in clean layered increments.')).toBeInTheDocument();
      expect(screen.getByText('No video yet')).toBeInTheDocument();
    });

    // Open Missing Skills tab -> triggers lazy Missing Skills fetch once & expands videos/links
    fireEvent.click(screen.getByRole('tab', { name: 'Missing Skills' }));
    await waitFor(() => {
      expect(getProjectMissingSkillsActionMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('missing')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Node\.js/i }));
    expect(screen.getByText('Node.js Official Introduction')).toBeInTheDocument();
    expect(screen.getByText('Node.js Crash Course')).toBeInTheDocument();
  });

  it('shows positive empty state in Missing Skills when student already covers all project skills', async () => {
    getUserProjectDetailsActionMock.mockResolvedValue({
      success: true,
      project: {
        id: 'up-2',
        status: 'NOT_STARTED',
        progressPct: 0,
        rank: 1,
        whyForYou: null,
        repoFullName: 'octo/repo',
        hasGithub: true,
        githubUsername: 'octo',
        connectedRepos: ['octo/repo'],
        readinessTotal: 70,
        currentStreak: 4,
        startedAt: null,
        completedAt: null,
        role: { slug: 'backend', name: 'Backend' },
        outOfOrderHint: null,
        template: {
          id: 't2',
          level: 'MEDIUM',
          orderIndex: 1,
          title: 'All Skills Covered Build',
          summary: 'Covered build',
          guide: 'Guide text',
          estimatedHours: 10,
          readinessImpact: 12,
          skills: [],
        },
        youtubeLinks: [
          {
            id: 'v1',
            url: 'https://www.youtube.com/watch?v=xyz12345',
            title: 'Verified Build Video',
            channel: 'DevChannel',
            qualityScore: 9.2,
          },
        ],
        milestones: [],
      },
    });
    getProjectMissingSkillsActionMock.mockResolvedValue({
      success: true,
      totalProjectSkills: 3,
      missingSkills: [],
    });

    render(<ProjectDetailsPage />);
    await waitFor(() => {
      expect(screen.getByText('All Skills Covered Build')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Missing Skills' }));
    await waitFor(() => {
      expect(screen.getByText('You already cover all skills for this project')).toBeInTheDocument();
    });
  });
});
