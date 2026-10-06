import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { plural } from '@/components/format';
import { showMenu } from '@/components/menu';
import { goBack } from '@/components/nav';
import { Button, Group, Notice, Pill, Row, Screen, Section, Segmented, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { MatchCandidate } from '@/core/importing';
import { pickTextFile } from '@/services/files';
import { applyImport, prepareImport, type ImportPreview, type ImportResult } from '@/services/importer';
import { refreshStale } from '@/services/refresh';
import { useAppState } from '@/state/app-state';

export default function ImportScreen() {
  const db = useSQLiteContext();
  const { settings, libraryChanged } = useAppState();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Map<number, MatchCandidate>>(new Map());
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function choose() {
    setError(null);
    const file = await pickTextFile().catch(() => null);
    if (!file) return;
    setBusy('reading');
    try {
      setPreview(await prepareImport(file));
      setChoices(new Map());
    } catch (e) {
      setError(e instanceof Error ? e.message : "This file can't be imported.");
    } finally {
      setBusy(null);
    }
  }

  function pickCandidate(index: number, options: MatchCandidate[]) {
    showMenu('Which one?', undefined, [
      ...options.map((o) => ({
        text: `${o.title}${o.year ? ` (${o.year})` : ''}`,
        onPress: () => setChoices((c) => new Map(c).set(index, o)),
      })),
      { text: 'Skip this one', style: 'cancel' as const },
    ]);
  }

  async function runImport() {
    if (!preview) return;
    setBusy('importing');
    try {
      setResult(await applyImport(db, preview, { mode, choices }));
      libraryChanged();
      refreshStale(db, settings.region)
        .then(() => libraryChanged())
        .catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The import failed. Nothing was changed.');
    } finally {
      setBusy(null);
    }
  }

  function confirmImport() {
    if (preview?.kind === 'backup' && mode === 'replace') {
      showMenu('Replace your library?', 'Titles and watched episodes that are not in the backup are removed from this device.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: runImport },
      ]);
    } else {
      runImport();
    }
  }

  if (result) {
    return (
      <Screen>
        <Notice text="Import finished." />
        <Group>
          <Row title="Added" value={String(result.added)} />
          <Row title="Updated" value={String(result.updated)} />
          <Row title="Already in your library" value={String(result.unchanged)} />
        </Group>
        <Button title="Done" onPress={() => goBack('/settings')} />
      </Screen>
    );
  }

  const matched = preview?.kind === 'external' ? preview.rows.filter((r, i) => r.match || choices.has(i)).length : 0;

  return (
    <Screen>
      <Txt color="textSecondary">Import an Episodic backup, a Letterboxd export, or your IMDb ratings (CSV).</Txt>
      <Button title={preview ? 'Choose another file' : 'Choose a file'} variant={preview ? 'secondary' : 'primary'} onPress={choose} />
      {busy === 'reading' ? (
        <View style={{ flexDirection: 'row', gap: Spacing.two, alignItems: 'center' }}>
          <ActivityIndicator />
          <Txt color="textSecondary">Reading the file and matching titles…</Txt>
        </View>
      ) : null}
      {error ? <Notice text={error} tone="error" /> : null}

      {preview?.kind === 'backup' ? (
        <>
          <Section title={preview.fileName}>
            <Group>
              <Row title="Titles" value={String(preview.library.titles.filter((t) => !t.deleted).length)} />
              <Row title="Watched episodes" value={String(preview.library.episodes.filter((e) => !e.deleted).length)} />
              {preview.skipped > 0 ? <Row title="Unreadable entries skipped" value={String(preview.skipped)} /> : null}
            </Group>
          </Section>
          <Segmented
            options={[
              { value: 'merge', label: 'Merge with my library' },
              { value: 'replace', label: 'Replace' },
            ]}
            value={mode}
            onChange={setMode}
          />
          <Txt variant="footnote" color="textSecondary">
            {mode === 'merge'
              ? 'Merging is safe to repeat: the newest change to each title wins and nothing is counted twice.'
              : 'Replace makes this backup your whole library on this device.'}
          </Txt>
        </>
      ) : null}

      {preview?.kind === 'external' ? (
        <>
          <Section title={preview.fileName}>
            <View style={{ flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' }}>
              <Pill label={`${matched} matched`} />
              {preview.rows.length - matched > 0 ? <Pill dashed label={`${preview.rows.length - matched} need a check`} /> : null}
              {preview.skipped > 0 ? <Pill dashed label={`${preview.skipped} skipped`} /> : null}
            </View>
          </Section>
          {preview.rows.some((r) => !r.match) ? (
            <Section title="Need a check" footer="Titles you skip are left out of the import.">
              <Group>
                {preview.rows.map((r, i) =>
                  r.match ? null : (
                    <Row
                      key={i}
                      title={`${r.row.title ?? r.row.imdbId ?? 'Unknown'}${r.row.year ? ` (${r.row.year})` : ''}`}
                      subtitle={
                        choices.get(i)
                          ? `Matched to ${choices.get(i)!.title}${choices.get(i)!.year ? ` (${choices.get(i)!.year})` : ''}`
                          : r.options.length
                            ? plural(r.options.length, 'possible match', 'possible matches')
                            : 'No match found on TMDB'
                      }
                      right={
                        r.options.length ? (
                          <Button small variant="secondary" title="Choose" onPress={() => pickCandidate(i, r.options)} />
                        ) : undefined
                      }
                    />
                  ),
                )}
              </Group>
            </Section>
          ) : null}
          <Txt variant="footnote" color="textSecondary">
            Titles you already have keep their status. Missing watch dates and ratings are filled in. Importing the same file twice changes nothing.
          </Txt>
        </>
      ) : null}

      {preview ? (
        <Button
          title={preview.kind === 'external' ? `Import ${plural(matched, 'title')}` : mode === 'merge' ? 'Merge' : 'Replace library'}
          variant={mode === 'replace' && preview.kind === 'backup' ? 'danger' : 'primary'}
          onPress={confirmImport}
          loading={busy === 'importing'}
          disabled={preview.kind === 'external' && matched === 0}
        />
      ) : null}
    </Screen>
  );
}
