import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Platform } from 'react-native';

import { Button, Group, Icon, Notice, Row, Screen, Section, ToggleRow } from '@/components/ui';
import type { BackupInclude } from '@/core/backup';
import { shareExport, type ExportKind } from '@/services/files';
import { useAppState } from '@/state/app-state';

const FORMATS: { kind: ExportKind; title: string; subtitle: string }[] = [
  { kind: 'backup', title: 'Full backup (.json)', subtitle: 'Everything. Import it back into Episodic on any device.' },
  { kind: 'csv', title: 'Spreadsheet (.csv)', subtitle: 'Shows, episodes and movies as rows.' },
  { kind: 'letterboxd', title: 'Letterboxd (.csv)', subtitle: 'Watched movies with dates and ratings.' },
  { kind: 'ics', title: 'Calendar (.ics)', subtitle: 'Upcoming episodes and releases for the next six months.' },
];

export default function ExportScreen() {
  const db = useSQLiteContext();
  const { settings } = useAppState();
  const [kind, setKind] = useState<ExportKind>('backup');
  const [include, setInclude] = useState<BackupInclude>({ shows: true, movies: true, history: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filtersApply = kind === 'backup' || kind === 'csv';

  async function onExport() {
    setBusy(true);
    setError(null);
    try {
      await shareExport(db, kind, include, settings.region);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Section title="Format" footer={Platform.select({
          web: 'The file downloads to this computer. Nothing is uploaded.',
          android: 'The file is created on this device and shared with the app you choose. Nothing is uploaded.',
          default: 'The file is created on this iPhone and shared with AirDrop, Files or Mail. Nothing is uploaded.',
        })}>
        <Group>
          {FORMATS.map((f) => (
            <Row
              key={f.kind}
              title={f.title}
              subtitle={f.subtitle}
              onPress={() => setKind(f.kind)}
              right={kind === f.kind ? <Icon name="checkmark" color="tint" /> : undefined}
            />
          ))}
        </Group>
      </Section>
      {filtersApply ? (
        <Section title="Include">
          <Group>
            <ToggleRow title="Shows" value={include.shows} onValueChange={(shows) => setInclude({ ...include, shows })} />
            <ToggleRow title="Movies" value={include.movies} onValueChange={(movies) => setInclude({ ...include, movies })} />
            <ToggleRow
              title="Watch history"
              subtitle="Watched episodes, watch dates and ratings"
              value={include.history}
              onValueChange={(history) => setInclude({ ...include, history })}
            />
          </Group>
        </Section>
      ) : null}
      {error ? <Notice text={error} tone="error" /> : null}
      <Button title="Export and share" onPress={onExport} loading={busy} disabled={filtersApply && !include.shows && !include.movies} />
    </Screen>
  );
}
