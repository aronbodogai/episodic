import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { stateLabel } from '@/components/format';
import { TitleHeader } from '@/components/title-parts';
import { Button, Group, Notice, Poster, Row, Screen, Section, Txt } from '@/components/ui';
import { normalizeDate, toDateString, yearOf } from '@/core/dates';
import { activeTitles, type TrackInput } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbCollection, TmdbSearchResult } from '@/tmdb/types';

interface Part {
  id: number;
  name: string;
  releaseDate: string | null;
  posterPath: string | null;
}

/** Release order, with movies that have no date yet at the end. TMDB lists parts in no particular order. */
function inReleaseOrder(parts: readonly TmdbSearchResult[]): Part[] {
  return parts
    .map((p) => ({
      id: p.id,
      name: p.title ?? p.name ?? 'Untitled',
      releaseDate: normalizeDate(p.release_date),
      posterPath: p.poster_path,
    }))
    .sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999'));
}

function toTrackInput(p: Part): TrackInput {
  return { type: 'movie', tmdbId: p.id, name: p.name, posterPath: p.posterPath, year: yearOf(p.releaseDate) };
}

export default function CollectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const collectionId = Number(id);
  const actions = useLibraryActions();
  const today = toDateString(new Date());
  const [collection, setCollection] = useState<TmdbCollection | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 'all' while adding the whole collection, or the ID of the one movie being added. */
  const [busy, setBusy] = useState<'all' | number | null>(null);

  const { data: library } = useLibraryQuery(
    async (db) => new Map((await activeTitles(db, 'movie')).map((t) => [t.tmdbId, t])),
  );

  useEffect(() => {
    tmdb
      .collectionDetails(collectionId)
      .then(setCollection, (e: unknown) => setError(e instanceof Error ? e.message : 'Could not load this collection.'));
  }, [collectionId]);

  const parts = collection ? inReleaseOrder(collection.parts) : [];
  // Movies already in the library keep their status: adding again would reset a watched one to the watchlist.
  const missing = library ? parts.filter((p) => !library.has(p.id)) : [];
  const inLibrary = parts.length - missing.length;
  const years = parts.map((p) => yearOf(p.releaseDate)).filter((y): y is number => y !== null);
  const span = years.length === 0 ? null : years[0] === years.at(-1) ? `${years[0]}` : `${years[0]}–${years.at(-1)}`;

  async function addAll() {
    setBusy('all');
    try {
      await actions.trackAll(missing.map(toTrackInput));
    } finally {
      setBusy(null);
    }
  }

  async function add(part: Part) {
    setBusy(part.id);
    try {
      await actions.track(toTrackInput(part));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: collection?.name ?? '' }} />
      {error ? <Notice text={error} tone="error" /> : null}
      {collection ? (
        <>
          <TitleHeader
            name={collection.name}
            posterPath={collection.poster_path}
            meta={[`${parts.length} ${parts.length === 1 ? 'movie' : 'movies'}`, span].filter(Boolean).join(' · ')}
            status={library && inLibrary > 0 ? `${inLibrary} of ${parts.length} in your library` : null}
          />

          {library ? (
            <Button
              title={
                missing.length === 0
                  ? 'All in your library'
                  : missing.length === parts.length
                    ? `Add all ${parts.length} to watchlist`
                    : `Add the other ${missing.length} to watchlist`
              }
              onPress={addAll}
              loading={busy === 'all'}
              disabled={missing.length === 0 || busy !== null}
            />
          ) : null}

          {collection.overview ? <Txt color="textSecondary">{collection.overview}</Txt> : null}

          <Section
            title="Movies"
            footer="Movies added from a collection go on your watchlist, with reminders for digital releases still to come.">
            <Group>
              {parts.map((p) => {
                const tracked = library?.get(p.id);
                const year = yearOf(p.releaseDate);
                const when = !p.releaseDate ? 'Date not announced' : p.releaseDate <= today ? `${year}` : `Coming ${year}`;
                const status = !tracked ? 'Watchlist' : tracked.state === 'planned' ? 'On watchlist' : stateLabel(tracked.state, 'movie');
                return (
                  <Row
                    key={p.id}
                    onPress={() => router.push(`/movie/${p.id}`)}
                    left={<Poster path={p.posterPath} title={p.name} width={40} />}
                    // Series titles share a long prefix ("Harry Potter and the…"), so they get a second line.
                    title={p.name}
                    numberOfLines={2}
                    subtitle={when}
                    right={
                      <Button
                        small
                        variant={tracked ? 'plain' : 'secondary'}
                        title={status}
                        disabled={tracked !== undefined || busy !== null}
                        loading={busy === p.id}
                        onPress={() => add(p)}
                      />
                    }
                  />
                );
              })}
            </Group>
          </Section>
        </>
      ) : null}
    </Screen>
  );
}
