import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { createContext, useContext, useEffect, useEffectEvent, useState, type ReactNode } from 'react';

import { loadAccount, type Account } from '@/services/auth';
import { cachedPlus } from '@/services/cloud-sync';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { keepStorage } from '@/services/storage';

interface AppState {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  /** Bumped after every library write so screens reload their queries. */
  libraryVersion: number;
  libraryChanged: () => void;
  account: Account | null;
  setAccount: (account: Account | null) => void;
  /** The account has Plus (cloud sync), as last checked with Supabase. */
  plus: boolean;
  setPlus: (plus: boolean) => void;
}

const AppStateContext = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(loadSettings);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [account, setAccount] = useState(loadAccount);
  const [plus, setPlus] = useState(() => cachedPlus(loadAccount()));

  const value: AppState = {
    settings,
    updateSettings: (patch) =>
      setSettings((current) => {
        const next = { ...current, ...patch };
        saveSettings(next);
        return next;
      }),
    libraryVersion,
    libraryChanged: () => {
      setLibraryVersion((v) => v + 1);
      keepStorage();
    },
    account,
    setAccount: (next) => {
      setAccount(next);
      setPlus(cachedPlus(next));
    },
    plus,
    setPlus,
  };
  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppState {
  const state = useContext(AppStateContext);
  if (!state) throw new Error('useAppState must be used inside AppStateProvider');
  return state;
}

/**
 * Loads data from the on-device database and reloads it whenever the library changes,
 * `key` changes, or `reload()` is called.
 */
export function useLibraryQuery<T>(load: (db: SQLiteDatabase) => Promise<T>, key = '') {
  const db = useSQLiteContext();
  const { libraryVersion } = useAppState();
  const [tick, setTick] = useState(0);
  const requestKey = `${libraryVersion}:${tick}:${key}`;
  const [state, setState] = useState<{ data: T | undefined; error: Error | null; loadedFor: string | null }>({
    data: undefined,
    error: null,
    loadedFor: null,
  });

  const run = useEffectEvent((isCancelled: () => boolean) => {
    const loadingFor = requestKey;
    load(db).then(
      (data) => {
        if (!isCancelled()) setState({ data, error: null, loadedFor: loadingFor });
      },
      (error: unknown) => {
        if (!isCancelled()) {
          setState((s) => ({ ...s, error: error instanceof Error ? error : new Error(String(error)), loadedFor: loadingFor }));
        }
      },
    );
  });

  useEffect(() => {
    let cancelled = false;
    run(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [db, requestKey]);

  return {
    data: state.data,
    error: state.error,
    loading: state.loadedFor !== requestKey,
    reload: () => setTick((t) => t + 1),
  };
}
