import { StateCreator } from 'zustand';
import {
  MENTOR_SESSION_STORAGE_KEY,
  type MentorMessageItem,
  type MentorSessionSummary,
} from '@/lib/ai/chatUtils';

export interface ChatSlice {
  isGenerating: boolean;
  setIsGenerating: (generating: boolean) => void;

  isReadingMode: boolean;
  activeReadingMessageId: string | null;
  setReadingMode: (isReadingMode: boolean, activeReadingMessageId?: string | null) => void;

  translateLanguage: string | null;
  setTranslateLanguage: (language: string | null) => void;

  chatDraft: string;
  setChatDraft: (draft: string) => void;

  activeMentorSessionId: string | null;
  setActiveMentorSessionId: (sessionId: string | null) => void;

  mentorLoginEpoch: string | null;
  setMentorLoginEpoch: (epoch: string | null) => void;

  mentorSessions: MentorSessionSummary[] | null;
  setMentorSessions: (
    sessions:
      | MentorSessionSummary[]
      | null
      | ((prev: MentorSessionSummary[] | null) => MentorSessionSummary[] | null),
  ) => void;

  mentorMessagesBySession: Record<string, MentorMessageItem[]>;
  setMentorMessagesForSession: (
    sessionId: string,
    messages:
      | MentorMessageItem[]
      | ((prev: MentorMessageItem[]) => MentorMessageItem[]),
  ) => void;

  resetMentorSessionState: () => void;
}

export const createChatSlice: StateCreator<ChatSlice, [], [], ChatSlice> = (set) => ({
  isGenerating: false,
  setIsGenerating: (isGenerating) => set({ isGenerating }),

  isReadingMode: false,
  activeReadingMessageId: null,
  setReadingMode: (isReadingMode, activeReadingMessageId = null) =>
    set({ isReadingMode, activeReadingMessageId }),

  translateLanguage: null,
  setTranslateLanguage: (translateLanguage) => set({ translateLanguage }),

  chatDraft: '',
  setChatDraft: (chatDraft) => set({ chatDraft }),

  activeMentorSessionId: null,
  setActiveMentorSessionId: (activeMentorSessionId) => set({ activeMentorSessionId }),

  mentorLoginEpoch: null,
  setMentorLoginEpoch: (mentorLoginEpoch) => set({ mentorLoginEpoch }),

  mentorSessions: null,
  setMentorSessions: (updater) =>
    set((state) => ({
      mentorSessions:
        typeof updater === 'function' ? updater(state.mentorSessions) : updater,
    })),

  mentorMessagesBySession: {},
  setMentorMessagesForSession: (sessionId, updater) =>
    set((state) => {
      const prevList = state.mentorMessagesBySession[sessionId] ?? [];
      const nextList = typeof updater === 'function' ? updater(prevList) : updater;
      return {
        mentorMessagesBySession: {
          ...state.mentorMessagesBySession,
          [sessionId]: nextList,
        },
      };
    }),

  resetMentorSessionState: () => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(MENTOR_SESSION_STORAGE_KEY);
      } catch {
        // ignore storage restrictions
      }
    }
    set({
      isGenerating: false,
      isReadingMode: false,
      activeReadingMessageId: null,
      chatDraft: '',
      activeMentorSessionId: null,
      mentorLoginEpoch: null,
      mentorSessions: null,
      mentorMessagesBySession: {},
    });
  },
});
