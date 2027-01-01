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
import type { MerchantPublic, MerchantsResponse, SessionResponse } from '@mcp/shared';
import { apiFetch, isAbortError } from '@/lib/api';

const STORAGE_KEY = 'campaign-studio.merchant';

interface AppContextValue {
  merchants: MerchantPublic[];
  merchantId: string | null;
  merchant: MerchantPublic | null;
  session: SessionResponse | null;
  booting: boolean;
  error: string | null;
  switchMerchant(id: string): void;
  reload(): void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
}

/** Convenience hook for components rendered only once the session is ready. */
export function useSession(): SessionResponse {
  const { session } = useApp();
  if (!session) throw new Error('Session is not ready yet');
  return session;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [merchants, setMerchants] = useState<MerchantPublic[]>([]);
  const [merchantId, setMerchantId] = useState<string | null>(null);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function boot() {
      try {
        setBooting(true);
        setError(null);
        const response = await apiFetch<MerchantsResponse>('/api/v1/merchants', {
          signal: controller.signal,
        });
        const list = response.merchants;
        setMerchants(list);
        let stored: string | null = null;
        try {
          stored = window.localStorage.getItem(STORAGE_KEY);
        } catch {
          stored = null;
        }
        const initial = list.find((item) => item.id === stored)?.id ?? list[0]?.id ?? null;
        setMerchantId(initial);
        if (!initial) {
          setBooting(false);
          setError('No demo merchants are configured.');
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
    if (!merchantId) return;
    const controller = new AbortController();
    async function loadSession() {
      try {
        setError(null);
        const data = await apiFetch<SessionResponse>('/api/v1/session', {
          merchantId,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setSession(data);
        setBooting(false);
      } catch (caught) {
        if (isAbortError(caught)) return;
        setError(caught instanceof Error ? caught.message : 'Failed to load the workspace.');
        setBooting(false);
      }
    }
    void loadSession();
    return () => controller.abort();
  }, [merchantId, reloadToken]);

  const switchMerchant = useCallback(
    (id: string) => {
      if (id === merchantId) return;
      try {
        window.localStorage.setItem(STORAGE_KEY, id);
      } catch {
        // localStorage can be unavailable (private mode); the switch still works.
      }
      setMerchantId(id);
      setSession((current) => (current?.merchant.id === id ? current : null));
    },
    [merchantId],
  );

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const merchant = useMemo(
    () => session?.merchant ?? merchants.find((item) => item.id === merchantId) ?? null,
    [merchants, merchantId, session],
  );

  const value = useMemo<AppContextValue>(
    () => ({ merchants, merchantId, merchant, session, booting, error, switchMerchant, reload }),
    [merchants, merchantId, merchant, session, booting, error, switchMerchant, reload],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
