import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAppStore } from '@/store/useAppStore';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe('useAppStore (UI-only Zustand Store)', () => {
  beforeEach(() => {
    useAppStore.setState({
      onboardingStep: 1,
      onboardingData: {
        fullName: '',
        username: '',
        email: '',
        targetRoleId: '',
        dreamRole: '',
        manualSkillIds: [],
        resumeFile: null,
        resumeName: null,
        githubUrl: '',
        linkedinUrl: '',
        linkedinText: '',
        portfolioUrl: '',
        weeklyHours: 10,
      },
      user: {
        id: 'test-user-1',
        name: 'Test User',
        username: 'test-user',
        email: 'test@example.com',
        avatarUrl: '',
        careerGoal: 'Backend Developer',
      },
      isAuthenticated: true,
      selectedProjectId: null,
      sidebarCollapsed: false,
      isReadingMode: false,
      activeReadingMessageId: null,
      translateLanguage: null,
      chatDraft: '',
      isGenerating: false,
    });
  });

  it('tracks onboarding form draft state cleanly', () => {
    useAppStore.getState().setOnboardingField('fullName', 'John Doe');
    useAppStore.getState().setOnboardingField('weeklyHours', 25);
    useAppStore.getState().setOnboardingStep(4);

    const state = useAppStore.getState();
    expect(state.onboardingData.fullName).toBe('John Doe');
    expect(state.onboardingData.weeklyHours).toBe(25);
    expect(state.onboardingStep).toBe(4);

    useAppStore.getState().resetOnboarding();
    expect(useAppStore.getState().onboardingStep).toBe(1);
    expect(useAppStore.getState().onboardingData.fullName).toBe('');
  });

  it('hydrates and clears lightweight UI session identity', () => {
    useAppStore.getState().syncUserProfile({
      id: 'db-user-1',
      fullName: 'Alice',
      email: 'alice@example.com',
      targetRoleName: 'Backend Developer',
    });

    expect(useAppStore.getState().isAuthenticated).toBe(true);
    expect(useAppStore.getState().user?.name).toBe('Alice');
    expect(useAppStore.getState().user?.careerGoal).toBe('Backend Developer');

    useAppStore.getState().updateAvatar('https://example.com/a.png');
    expect(useAppStore.getState().user?.avatarUrl).toBe('https://example.com/a.png');

    useAppStore.getState().logout();
    expect(useAppStore.getState().isAuthenticated).toBe(false);
    expect(useAppStore.getState().user).toBeNull();
  });

  it('keeps UI-only layout, theme, modal, and chat reading controls without server data', () => {
    const store = useAppStore.getState();
    expect('careerScore' in store).toBe(false);
    expect('projects' in store).toBe(false);
    expect('roadmaps' in store).toBe(false);
    expect('githubAnalytics' in store).toBe(false);
    expect('isRoastMode' in store).toBe(false);
    expect('isMockInterview' in store).toBe(false);

    store.setSidebarCollapsed(true);
    store.selectProject('proj-1');
    store.setReadingMode(true, 'msg-1');
    store.setTranslateLanguage('Hindi');
    store.setChatDraft('Help me plan my next project');

    const updated = useAppStore.getState();
    expect(updated.sidebarCollapsed).toBe(true);
    expect(updated.selectedProjectId).toBe('proj-1');
    expect('accentTheme' in updated).toBe(false);
    expect(updated.isReadingMode).toBe(true);
    expect(updated.activeReadingMessageId).toBe('msg-1');
    expect(updated.translateLanguage).toBe('Hindi');
    expect(updated.chatDraft).toBe('Help me plan my next project');
  });
});
