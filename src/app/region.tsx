import { useSQLiteContext } from 'expo-sqlite';

import { goBack } from '@/components/nav';
import { Group, Icon, Row, Screen, Section } from '@/components/ui';
import { refreshStale } from '@/services/refresh';
import { REGIONS } from '@/services/settings';
import { useAppState } from '@/state/app-state';

export default function RegionScreen() {
  const db = useSQLiteContext();
  const { settings, updateSettings, libraryChanged } = useAppState();

  function choose(code: string) {
    updateSettings({ region: code });
    // Release dates and streaming services differ by country, so refetch them.
    refreshStale(db, code)
      .then(() => libraryChanged())
      .catch(() => {});
    goBack('/settings');
  }

  return (
    <Screen>
      <Section footer="Decides which release dates and streaming services you see.">
        <Group>
          {REGIONS.map((r) => (
            <Row
              key={r.code}
              title={r.name}
              onPress={() => choose(r.code)}
              right={r.code === settings.region ? <Icon name="checkmark" color="tint" /> : undefined}
            />
          ))}
        </Group>
      </Section>
    </Screen>
  );
}
