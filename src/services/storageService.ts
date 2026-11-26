import { INITIAL_WORKSPACE_STATE, WorkspaceState } from '../data/seedData';

const PROTOTYPE_STORAGE_KEY = 'crm_creator_rights_workspace_v1';

/**
 * Persistence adapter for the frontend prototype.
 * Designed with clean boundaries so these synchronous/local operations
 * can be swapped for authenticated REST or GraphQL API calls later.
 */
export const storageService = {
  loadWorkspace(): WorkspaceState {
    try {
      const raw = window.localStorage.getItem(PROTOTYPE_STORAGE_KEY);
      if (!raw) {
        return INITIAL_WORKSPACE_STATE;
      }
      const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
      return {
        ...INITIAL_WORKSPACE_STATE,
        ...parsed,
        settings: {
          ...INITIAL_WORKSPACE_STATE.settings,
          ...(parsed.settings ?? {}),
        },
        readNotificationIds: Array.isArray(parsed.readNotificationIds)
          ? parsed.readNotificationIds
          : [],
      };
    } catch {
      return INITIAL_WORKSPACE_STATE;
    }
  },

  saveWorkspace(state: WorkspaceState): void {
    try {
      window.localStorage.setItem(PROTOTYPE_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues in restricted browser contexts
    }
  },

  resetWorkspace(): WorkspaceState {
    try {
      window.localStorage.removeItem(PROTOTYPE_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors
    }
    return INITIAL_WORKSPACE_STATE;
  },
};
