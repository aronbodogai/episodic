import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { plural } from '@/components/format';
import { showMenu } from '@/components/menu';
import { goBack } from '@/components/nav';
import { Button, Group, Notice, Pill, Row, Screen, Section, Segmented, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { MatchCandidate } from '@/core/importing';
import { pickImportFiles } from '@/services/files';
import {
  applyImport,
  chosenMatch,
  prepareImport,
  type ImportPreview,
  type ImportProgress,
  type ImportResult,
  type ResolvedRow,
} from '@/services/importer';
import { refreshStale } from '@/services/refresh';
import { useAppState } from '@/state/app-state';

const STEP_LABELS: Record<ImportProgress['step'], string> = {
  shows: 'Matching shows',
  episodes: 'Matching episodes',
  movies: 'Matching movies',
};

function progressText(p: ImportProgress | null): string {
  if (!p) return 'Reading the file and matching titles…';
  const unit = p.step === 'episodes' ? 'seasons' : p.step;
  return `${STEP_LABELS[p.step]}… ${p.done.toLocaleString()} of ${plural(p.total, unit.slice(0, -1), unit)}`;
}

function described(c: MatchCandidate): string {
  return `${c.title}${c.year ? ` (${c.year})` : ''}`;
}

export default function ImportScreen() {
  const db = useSQLiteContext();
  const { settings, libraryChanged } = useAppState();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Map<number, MatchCandidate | null>>(new Map());
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function choose() {
    setError(null);
    let picked: Awaited<ReturnType<typeof pickImportFiles>>;
    try {
      picked = await pickImportFiles();
    } catch (e) {
      setError(e instanceof Error ? e.message : "This file can't be read.");
      return;
    }
    if (!picked) return;
    setBusy('reading');
    setProgress(null);
    try {
      setPreview(await prepareImport(picked, setProgress));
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
        text: described(o),
        onPress: () => setChoices((c) => new Map(c).set(index, o)),
      })),
      { text: 'Skip this one', onPress: () => setChoices((c) => new Map(c).set(index, null)) },
      { text: 'Cancel', style: 'cancel' as const },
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
          {result.episodes !== undefined ? <Row title="Watched episodes added" value={result.episodes.toLocaleString()} /> : null}
        </Group>
        <Button title="Done" onPress={() => goBack('/settings')} />
      </Screen>
    );
  }

  const external = preview?.kind === 'external' ? preview : null;
  const matchOf = (i: number) => (external ? chosenMatch(external, i, choices) : null);
  const matched = external ? external.rows.filter((_, i) => matchOf(i)).length : 0;
  const episodes = external ? external.rows.reduce((n, r, i) => n + (matchOf(i) ? (r.episodes?.length ?? 0) : 0), 0) : 0;
  const unmatched = external ? external.rows.filter((r) => !r.match).length : 0;
  const guessed = external ? external.rows.filter((r) => r.guessed).length : 0;
  // Say which rows are shows when an import has both.
  const mixed = !!external && external.rows.some((r) => r.row.kind === 'tv') && external.rows.some((r) => r.row.kind === 'movie');

  function rowTitle(r: ResolvedRow): string {
    return `${r.row.title ?? r.row.imdbId ?? 'Unknown'}${r.row.year ? ` (${r.row.year})` : ''}`;
  }

  function rowSubtitle(r: ResolvedRow, i: number): string {
    const choice = matchOf(i);
    const status = choice
      ? r.match && choice.tmdbId === r.match.tmdbId && r.guessed
        ? `Best guess: ${described(choice)}`
        : `Matched to ${described(choice)}`
      : choices.has(i)
        ? 'Skipped'
        : r.options.length
          ? plural(r.options.length, 'possible match', 'possible matches')
          : 'No match found on TMDB';
    const parts = [mixed ? (r.row.kind === 'tv' ? 'Show' : 'Movie') : null, status, r.episodes?.length ? plural(r.episodes.length, 'watched episode') : null];
    return parts.filter(Boolean).join(' · ');
  }

  return (
    <Screen>
      <Txt color="textSecondary">
        Import an Episodic backup, a Letterboxd export, your IMDb ratings (CSV), or a TV Time data export (the zip, or the CSV files from it).
      </Txt>
      <Button title={preview ? 'Choose another file' : 'Choose a file'} variant={preview ? 'secondary' : 'primary'} onPress={choose} />
      {busy === 'reading' ? (
        <View style={{ flexDirection: 'row', gap: Spacing.two, alignItems: 'center' }}>
          <ActivityIndicator />
          <Txt color="textSecondary">{progressText(progress)}</Txt>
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

      {external ? (
        <>
          <Section title={external.fileName}>
            <View style={{ flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' }}>
              <Pill label={`${matched} matched`} />
              {episodes > 0 ? <Pill label={plural(episodes, 'watched episode')} /> : null}
              {unmatched > 0 ? <Pill dashed label={`${unmatched} need a check`} /> : null}
              {guessed > 0 ? <Pill dashed label={plural(guessed, 'best guess', 'best guesses')} /> : null}
              {external.skipped > 0 ? <Pill dashed label={`${external.skipped} skipped`} /> : null}
            </View>
          </Section>
          {unmatched > 0 ? (
            <Section title="Need a check" footer="Titles you skip are left out of the import.">
              <Group>
                {external.rows.map((r, i) =>
                  r.match ? null : (
                    <Row
                      key={i}
                      title={rowTitle(r)}
                      subtitle={rowSubtitle(r, i)}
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
          {guessed > 0 ? (
            <Section
              title="Best guesses"
              footer="These had no release year to go by, so the most popular title with that name was picked. Change any that are wrong."
            >
              <Group>
                {external.rows.map((r, i) =>
                  r.guessed ? (
                    <Row
                      key={i}
                      title={rowTitle(r)}
                      subtitle={rowSubtitle(r, i)}
                      right={<Button small variant="secondary" title="Change" onPress={() => pickCandidate(i, r.options)} />}
                    />
                  ) : null,
                )}
              </Group>
            </Section>
          ) : null}
          <Txt variant="footnote" color="textSecondary">
            Titles you already have keep their status. Missing watch dates and ratings are filled in
            {episodes > 0 ? ', and watched episodes are added to yours' : ''}. Importing the same file twice changes nothing.
          </Txt>
        </>
      ) : null}

      {preview ? (
        <Button
          title={external ? `Import ${plural(matched, 'title')}` : mode === 'merge' ? 'Merge' : 'Replace library'}
          variant={mode === 'replace' && preview.kind === 'backup' ? 'danger' : 'primary'}
          onPress={confirmImport}
          loading={busy === 'importing'}
          disabled={!!external && matched === 0}
        />
      ) : null}
    </Screen>
  );
}
