'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { WorkspaceContextResponse, WorkspacePublic, WorkspacesResponse } from '@mcp/shared';
import { apiFetch, isAbortError } from '@/lib/api';

const STORAGE_KEY = 'session-studio.workspace';

interface AppContextValue {
  workspaces: WorkspacePublic[];
  workspaceId: string | null;
  workspace: WorkspacePublic | null;
  context: WorkspaceContextResponse | null;
  booting: boolean;
  error: string | null;
  switchWorkspace(id: string): void;
  reload(): void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used within AppProvider');
  return value;
}

/** Convenience hook for components rendered only once the workspace context is ready. */
export function useWorkspace(): WorkspaceContextResponse {
  const { context } = useApp();
  if (!context) throw new Error('Workspace context is not ready yet');
  return context;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [workspaces, setWorkspaces] = useState<WorkspacePublic[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspaceContext, setWorkspaceContext] = useState<WorkspaceContextResponse | null>(null);
  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function boot() {
      try {
        setBooting(true);
        setError(null);
        const response = await apiFetch<WorkspacesResponse>('/api/v1/workspaces', {
          signal: controller.signal,
        });
        const list = response.workspaces;
        setWorkspaces(list);
        let stored: string | null = null;
        try {
          stored = window.localStorage.getItem(STORAGE_KEY);
        } catch {
          stored = null;
        }
        const initial = list.find((item) => item.id === stored)?.id ?? list[0]?.id ?? null;
        setWorkspaceId(initial);
        if (!initial) {
          setBooting(false);
          setError('No demo workspaces are configured.');
        }
      } catch (caught) {
        if (isAbortError(caught)) return;
        setError(caught instanceof Error ? caught.message : 'Failed to load the workspace.');
        setBooting(false);
      }
    }
    void boot();
    return () => controller.abort();
  }, [reloadToken]);

  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    async function loadContext() {
      try {
        setError(null);
        const data = await apiFetch<WorkspaceContextResponse>('/api/v1/workspace', {
          workspaceId,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setWorkspaceContext(data);
        setBooting(false);
      } catch (caught) {
        if (isAbortError(caught)) return;
        setError(caught instanceof Error ? caught.message : 'Failed to load the workspace.');
        setBooting(false);
      }
    }
    void loadContext();
    return () => controller.abort();
  }, [workspaceId, reloadToken]);

  const switchWorkspace = useCallback(
    (id: string) => {
      if (id === workspaceId) return;
      try {
        window.localStorage.setItem(STORAGE_KEY, id);
      } catch {
        // localStorage can be unavailable (private mode); the switch still works.
      }
      setWorkspaceId(id);
      setWorkspaceContext((current) => (current?.workspace.id === id ? current : null));
    },
    [workspaceId],
  );

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const workspace = useMemo(
    () => workspaceContext?.workspace ?? workspaces.find((item) => item.id === workspaceId) ?? null,
    [workspaces, workspaceId, workspaceContext],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      workspaces,
      workspaceId,
      workspace,
      context: workspaceContext,
      booting,
      error,
      switchWorkspace,
      reload,
    }),
    [workspaces, workspaceId, workspace, workspaceContext, booting, error, switchWorkspace, reload],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
