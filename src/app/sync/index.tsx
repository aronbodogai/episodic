import { router } from 'expo-router';
import { Platform, View } from 'react-native';

import { onThisDevice, plural } from '@/components/format';
import { Badge, Group, Row, Screen, Section, Txt } from '@/components/ui';
import { PLUS_ENABLED } from '@/services/config';
import { useLibraryQuery } from '@/state/app-state';

function Title({ text, badge }: { text: string; badge?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Txt variant="headline">{text}</Txt>
      {badge ? <Badge label={badge} filled={badge !== 'FREE'} /> : null}
    </View>
  );
}

export default function SyncScreen() {
  const { data } = useLibraryQuery(async (db) => {
    const row = await db.getFirstAsync<{ shows: number; movies: number; episodes: number }>(
      `SELECT
         (SELECT COUNT(*) FROM titles WHERE deleted = 0 AND type = 'tv') AS shows,
         (SELECT COUNT(*) FROM titles WHERE deleted = 0 AND type = 'movie') AS movies,
         (SELECT COUNT(*) FROM watched WHERE deleted = 0) AS episodes`,
    );
    return row ?? { shows: 0, movies: 0, episodes: 0 };
  });

  return (
    <Screen>
      <Txt color="textSecondary">Your library is {onThisDevice}. Choose how it reaches your other devices.</Txt>
      <Section>
        <Group>
          <Row
            title={<Title text="Nearby sync" badge={PLUS_ENABLED ? 'FREE' : undefined} />}
            subtitle={`${Platform.OS === 'android' ? 'Android phones and tablets' : 'iPhone and iPad'} over Bluetooth or Wi-Fi. No internet, no account.`}
            onPress={() => router.push('/sync/nearby')}
            chevron
            numberOfLines={2}
          />
          {PLUS_ENABLED ? (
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
