import { StateCreator } from 'zustand';

export interface UiSlice {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  selectedProjectId: string | null;
  selectProject: (id: string | null) => void;
}

export const createUiSlice: StateCreator<UiSlice, [], [], UiSlice> = (set) => ({
  sidebarCollapsed: false,
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  selectedProjectId: null,
  selectProject: (selectedProjectId) => set({ selectedProjectId }),
});
