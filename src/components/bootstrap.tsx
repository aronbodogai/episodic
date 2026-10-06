import * as SplashScreen from 'expo-splash-screen';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useEffectEvent } from 'react';
import { AppState } from 'react-native';

import { loadRemoteConfig } from '@/services/config';
import { refreshStale } from '@/services/refresh';
import { rescheduleReminders } from '@/services/reminders';
import { useAppState } from '@/state/app-state';

/**
 * Background housekeeping: hides the splash screen once the database is open, then refreshes
 * TMDB data and re-plans reminders on launch and whenever the app comes back to the foreground.
 * Only titles with missing or old cached data are fetched, so this is cheap when nothing changed.
 */
export function Bootstrap() {
  const db = useSQLiteContext();
  const { settings, libraryChanged } = useAppState();

  const refresh = useEffectEvent(async () => {
    await loadRemoteConfig();
    const result = await refreshStale(db, settings.region);
    if (result.refreshed > 0) libraryChanged();
    await rescheduleReminders(db, settings);
  });

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    refresh().catch(() => {});
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh().catch(() => {});
    });
    return () => sub.remove();
  }, []);

  return null;
}
