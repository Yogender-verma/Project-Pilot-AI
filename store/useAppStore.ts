import { create } from 'zustand';
import { createOnboardingSlice, OnboardingSlice } from './slices/onboardingSlice';
import { createAuthSlice, AuthSlice } from './slices/authSlice';
import { createChatSlice, ChatSlice } from './slices/chatSlice';
import { createUiSlice, UiSlice } from './slices/uiSlice';

export interface AppStore
  extends OnboardingSlice,
    AuthSlice,
    ChatSlice,
    UiSlice {}

export const useAppStore = create<AppStore>()((set, get, api) => ({
  ...createOnboardingSlice(set, get, api),
  ...createAuthSlice(set, get, api),
  ...createChatSlice(set, get, api),
  ...createUiSlice(set, get, api),
}));
