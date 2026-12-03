import { StateCreator } from 'zustand';
import { MENTOR_SESSION_STORAGE_KEY } from '@/lib/ai/chatUtils';

export interface UiSessionUser {
  id: string;
  name: string;
  username?: string;
  email: string;
  avatarUrl?: string | null;
  careerGoal?: string;
}

export interface AuthSlice {
  user: UiSessionUser | null;
  isAuthenticated: boolean;
  logout: () => void;
  setUiUser: (user: UiSessionUser | null) => void;
  updateAvatar: (avatarUrl: string) => void;
  updatePortfolioVisibility: (portfolioPublic: boolean, username?: string) => void;
  syncUserProfile: (dbUser: {
    id?: string;
    fullName?: string | null;
    username?: string | null;
    email?: string | null;
    imageUrl?: string | null;
    dreamRole?: string | null;
    targetRoleName?: string | null;
  } | null) => void;
}

export const createAuthSlice: StateCreator<AuthSlice, [], [], AuthSlice> = (set) => ({
  user: null,
  isAuthenticated: false,

  logout: () => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(MENTOR_SESSION_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
    }
    set({
      user: null,
      isAuthenticated: false,
      activeMentorSessionId: null,
      mentorLoginEpoch: null,
      mentorSessions: null,
      mentorMessagesBySession: {},
    } as unknown as Partial<AuthSlice>);
  },

  setUiUser: (user) =>
    set({
      user,
      isAuthenticated: Boolean(user),
    }),

  updateAvatar: (avatarUrl) =>
    set((state) => {
      if (!state.user) return {};
      return {
        user: {
          ...state.user,
          avatarUrl,
        },
      };
    }),

  updatePortfolioVisibility: (_portfolioPublic, username) =>
    set((state) => {
      if (!state.user) return {};
      return {
        user: {
          ...state.user,
          ...(username ? { username } : {}),
        },
      };
    }),

  syncUserProfile: (dbUser) => {
    if (!dbUser) return;
    set({
      isAuthenticated: true,
      user: {
        id: dbUser.id || '',
        name: dbUser.fullName || dbUser.email?.split('@')[0] || 'User',
        username: dbUser.username || undefined,
        email: dbUser.email || '',
        avatarUrl: dbUser.imageUrl || null,
        careerGoal: dbUser.targetRoleName || dbUser.dreamRole || '',
      },
    });
  },
});
