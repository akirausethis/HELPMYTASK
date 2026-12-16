import { create } from "zustand";

interface WorkspaceUiState {
  isSidebarCollapsed: boolean;
  isCreateModalOpen: boolean;
  searchQuery: string;
  includeArchived: boolean;
  toggleSidebar: () => void;
  setCreateModalOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;
  setIncludeArchived: (include: boolean) => void;
}

export const useWorkspaceUiStore = create<WorkspaceUiState>((set) => ({
  isSidebarCollapsed: false,
  isCreateModalOpen: false,
  searchQuery: "",
  includeArchived: false,
  toggleSidebar: () =>
    set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
  setCreateModalOpen: (open) => set({ isCreateModalOpen: open }),
  setSearchQuery: (query) => set({ searchQuery: query }),
  setIncludeArchived: (include) => set({ includeArchived: include }),
}));
