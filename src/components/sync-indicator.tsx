import { router } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { ActivityIndicator, Platform, Pressable } from 'react-native';

import { formatDay, formatTime } from '@/components/format';
import { Icon } from '@/components/icon';
import { toDateString } from '@/core/dates';
import { useTheme } from '@/hooks/use-theme';
import { subscribeSyncStatus, syncStatus, type SyncStatus } from '@/services/cloud-sync';
import { useAppState } from '@/state/app-state';

export function describeSync(status: SyncStatus): string {
  if (status.syncing || status.pending) return 'Syncing…';
  if (status.error) return `Couldn't sync, trying again soon. ${status.error}`;
  if (!status.lastSyncedAt) return 'Not synced yet.';
  const at = new Date(status.lastSyncedAt);
  const today = toDateString(new Date());
  const day = formatDay(toDateString(at), today);
  return `Up to date. Synced ${day === 'Today' ? '' : `${day} `}at ${formatTime(at.getHours(), at.getMinutes())}.`;
}

/**
 * A cloud in the corner of each tab and title page while cloud sync is on: spinning from the
 * moment something changes until it reaches the account, then synced or failing. Opens the sync screen.
 */
export function SyncIndicator({ inHeader = false }: { inHeader?: boolean }) {
  const theme = useTheme();
  const { account, plus } = useAppState();
  const status = useSyncExternalStore(subscribeSyncStatus, syncStatus);
  if (!account || !plus) return null;

  return (
    <Pressable
      onPress={() => router.push('/sync')}
      accessibilityRole="button"
      accessibilityLabel={`Cloud sync. ${describeSync(status)}`}
      // 24 wide in the layout, with a 48 wide press area.
      style={{ width: 48, height: 48, margin: -12, alignItems: 'center', justifyContent: 'center', marginRight: inHeader && Platform.OS === 'web' ? 4 : -12 }}>
      {status.syncing || status.pending ? (
        <ActivityIndicator size="small" color={theme.textSecondary} />
      ) : status.error ? (
        <Icon name="exclamationmark.icloud" size={22} color="danger" />
      ) : status.lastSyncedAt ? (
        <Icon name="checkmark.icloud" size={22} color="textSecondary" />
      ) : (
        <Icon name="icloud" size={22} color="textSecondary" />
      )}
    </Pressable>
  );
}
