import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useEffectEvent, useRef } from 'react';
import { AppState } from 'react-native';

import { publishCalendar } from '@/services/calendar';
import { isNotPlus, markSyncPending, syncNow } from '@/services/cloud-sync';
import { linkAlerts } from '@/services/reminders';
import { useAppState } from '@/state/app-state';

/** While the app is open, checks this often for changes from other devices. */
const POLL_MS = 60 * 1000;
/** After a change here, waits this long for more before pushing. */
const DEBOUNCE_MS = 2000;

/**
 * Keeps a Plus account's library in sync: on launch, when the app comes back to the foreground,
 * shortly after each change on this device, and every minute while it's open. Devices that
 * publish the Plus calendar feed update it after each round, when it changed, and browsers that
 * allow notifications stay linked to the account for Plus alerts.
 */
export function CloudSync() {
  const db = useSQLiteContext();
  const { account, plus, setPlus, libraryVersion, libraryChanged } = useAppState();
  const active = !!account && plus;
  const syncedVersion = useRef(libraryVersion);

  const sync = useEffectEvent(() => {
    if (!account || !plus) return;
    syncedVersion.current = libraryVersion;
    syncNow(db, account, libraryChanged)
      .then(() => Promise.all([publishCalendar(db), linkAlerts()]))
      .catch((error: unknown) => {
        if (isNotPlus(error)) setPlus(false);
        // Otherwise offline or a server hiccup: the next round tries again.
      });
  });

  useEffect(() => {
    if (!active) return;
    sync();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, POLL_MS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [active]);

  useEffect(() => {
    if (!active || libraryVersion === syncedVersion.current) return;
    markSyncPending();
    const timer = setTimeout(sync, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [active, libraryVersion]);

  return null;
}
