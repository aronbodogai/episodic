import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';

import { formatDay, formatTime, onThisDevice, plural } from '@/components/format';
import { Badge, Button, Group, Row, Screen, Section, Txt } from '@/components/ui';
import { toDateString } from '@/core/dates';
import { checkPlus, isNotPlus, subscribeSyncStatus, syncNow, syncStatus, type SyncStatus } from '@/services/cloud-sync';
import { PLUS_ENABLED } from '@/services/config';
import { useAppState, useLibraryQuery } from '@/state/app-state';

function Title({ text, badge }: { text: string; badge?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Txt variant="headline">{text}</Txt>
      {badge ? <Badge label={badge} filled={badge !== 'FREE'} /> : null}
    </View>
  );
}

function describeSync(status: SyncStatus): string {
  if (status.syncing) return 'Syncing…';
  if (status.error) return `Couldn't sync, trying again soon. ${status.error}`;
  if (!status.lastSyncedAt) return 'Not synced yet.';
  const at = new Date(status.lastSyncedAt);
  const today = toDateString(new Date());
  const day = formatDay(toDateString(at), today);
  return `Up to date. Synced ${day === 'Today' ? '' : `${day} `}at ${formatTime(at.getHours(), at.getMinutes())}.`;
}

export default function SyncScreen() {
  const db = useSQLiteContext();
  const { account, plus, setPlus, libraryChanged } = useAppState();
  const status = useSyncExternalStore(subscribeSyncStatus, syncStatus);

  // Plus is switched on in Supabase, so look again each time someone comes here.
  useFocusEffect(() => {
    if (account) checkPlus(account).then(setPlus, () => {});
  });

  const { data } = useLibraryQuery(async (database) => {
    const row = await database.getFirstAsync<{ shows: number; movies: number; episodes: number }>(
      `SELECT
         (SELECT COUNT(*) FROM titles WHERE deleted = 0 AND type = 'tv') AS shows,
         (SELECT COUNT(*) FROM titles WHERE deleted = 0 AND type = 'movie') AS movies,
         (SELECT COUNT(*) FROM watched WHERE deleted = 0) AS episodes`,
    );
    return row ?? { shows: 0, movies: 0, episodes: 0 };
  });

  function syncTap() {
    if (!account) return;
    syncNow(db, account, libraryChanged).catch((error: unknown) => {
      if (isNotPlus(error)) setPlus(false);
    });
  }

  return (
    <Screen>
      <Txt color="textSecondary">
        {plus
          ? `Your library is ${onThisDevice} and in your account, so every device you sign in on has it.`
          : `Your library is ${onThisDevice}. Choose how it reaches your other devices.`}
      </Txt>
      <Section>
        <Group>
          {plus ? (
            <Row
              title={<Title text="Cloud sync" badge="PLUS" />}
              subtitle={
                <Txt variant="footnote" color={status.error ? 'danger' : 'textSecondary'}>
                  {describeSync(status)}
                </Txt>
              }
              right={<Button small variant="secondary" title="Sync now" onPress={syncTap} loading={status.syncing} />}
            />
          ) : null}
          <Row
            title={<Title text="Nearby sync" badge={PLUS_ENABLED && !plus ? 'FREE' : undefined} />}
            subtitle={`${Platform.OS === 'android' ? 'Android phones and tablets' : 'iPhone and iPad'} over Bluetooth or Wi-Fi. No internet, no account.`}
            onPress={() => router.push('/sync/nearby')}
            chevron
            numberOfLines={2}
          />
          {PLUS_ENABLED && !plus ? (
            <Row
              title={<Title text="Cloud sync" badge="PLUS" />}
              subtitle="Automatic on every device, including the web."
              onPress={() => router.push('/plans')}
              chevron
            />
          ) : null}
          <Row title="Backup file" subtitle="Export now, import on any device." onPress={() => router.push('/export')} chevron />
        </Group>
      </Section>
      {data ? (
        <Txt variant="mono" color="textSecondary">
          {[plural(data.shows, 'show'), plural(data.episodes, 'episode'), plural(data.movies, 'movie')].join(' · ')}
        </Txt>
      ) : null}
    </Screen>
  );
}
