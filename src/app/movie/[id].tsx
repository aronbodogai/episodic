import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { formatDate, stateLabel } from '@/components/format';
import { chooseState, confirmReminders, PlexRow, Providers, StarRating, TitleHeader } from '@/components/title-parts';
import { Button, Group, Notice, Poster, Row, Screen, Section, ToggleRow, Txt } from '@/components/ui';
import { toDateString, yearOf } from '@/core/dates';
import { getMovie } from '@/data/cache';
import { getTitle } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { regionReleases } from '@/services/refresh';
import { regionName } from '@/services/settings';
import { useAppState, useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbMovieDetails } from '@/tmdb/types';

export default function MovieScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tmdbId = Number(id);
  const { settings } = useAppState();
  const actions = useLibraryActions();
  const today = toDateString(new Date());
  const [details, setDetails] = useState<TmdbMovieDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data } = useLibraryQuery(async (db) => {
    const title = await getTitle(db, 'movie', tmdbId);
    return { title: title && !title.deleted ? title : null, cache: await getMovie(db, tmdbId) };
  }, String(tmdbId));

  useEffect(() => {
    tmdb.movieDetails(tmdbId).then(setDetails, (e: unknown) => setError(e instanceof Error ? e.message : 'Could not load this movie.'));
  }, [tmdbId]);

  const tracked = data?.title ?? null;
  const name = details?.title ?? tracked?.name ?? '';
  const year = yearOf(details?.release_date) ?? tracked?.year ?? null;
  const releases = details ? regionReleases(details, settings.region) : data?.cache;
  const runtime = details?.runtime ?? data?.cache?.runtime;
  const collection = details?.belongs_to_collection;

  async function add(watched: boolean) {
    setBusy(true);
    try {
      await actions.track({
        type: 'movie',
        tmdbId,
        name,
        posterPath: details?.poster_path ?? null,
        year,
        imdbId: details?.imdb_id ?? null,
      });
      if (watched) await actions.setMovieWatched(tmdbId, true);
    } finally {
      setBusy(false);
    }
  }

  async function setRemind(value: boolean) {
    if (value && !(await confirmReminders())) return;
    await actions.update('movie', tmdbId, { remind: value });
  }

  const releaseRow = (label: string, hint: string, date: string | null | undefined) => (
    <Row
      title={label}
      subtitle={hint}
      value={date ? `${formatDate(date)}${date <= today ? ' ✓' : ''}` : 'Not announced'}
    />
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: name }} />
      {error && !tracked ? <Notice text={error} tone="error" /> : null}
      <TitleHeader
        name={name}
        posterPath={details?.poster_path ?? tracked?.posterPath}
        meta={[year, runtime ? `${Math.floor(runtime / 60)} h ${runtime % 60} min` : null, details?.genres[0]?.name]
          .filter(Boolean)
          .join(' · ')}
        status={tracked ? stateLabel(tracked.state, 'movie') : null}
      />

      {tracked ? (
        <Group>
          <Row
            title="Status"
            value={stateLabel(tracked.state, 'movie')}
            chevron
            onPress={() =>
              chooseState(
                'movie',
                tracked.state,
                (state) =>
                  state === 'completed' ? actions.setMovieWatched(tmdbId, true) : actions.update('movie', tmdbId, { state }),
                () => actions.remove('movie', tmdbId),
              )
            }
          />
          <ToggleRow
            title="Remind me on digital release"
            subtitle={
              !releases?.digital
                ? 'When a date is announced'
                : releases.digital <= today
                  ? `Out since ${formatDate(releases.digital)}`
                  : `${formatDate(releases.digital)}, in your morning digest`
            }
            value={tracked.remind}
            onValueChange={setRemind}
          />
          {tracked.state === 'completed' ? (
            <Row
              title={tracked.watchedAt ? `Watched ${formatDate(tracked.watchedAt)}` : 'Watched'}
              right={<StarRating value={tracked.rating} onChange={(rating) => actions.update('movie', tmdbId, { rating })} />}
            />
          ) : (
            <Row title="Mark watched" onPress={() => actions.setMovieWatched(tmdbId, true)} chevron />
          )}
        </Group>
      ) : (
        <Group>
          <Row title="Add to watchlist" onPress={() => add(false)} disabled={busy || !name} chevron />
          <Row title="Mark watched" onPress={() => add(true)} disabled={busy || !name} chevron />
        </Group>
      )}

      <Group>
        <PlexRow kind="movie" tmdbId={tmdbId} />
      </Group>

      {details?.overview ? <Txt color="textSecondary">{details.overview}</Txt> : null}

      {collection ? (
        <Section title="Part of a collection">
          <Group>
            <Row
              left={<Poster path={collection.poster_path} title={collection.name} width={40} />}
              title={collection.name}
              subtitle="Every movie in the series"
              onPress={() => router.push(`/collection/${collection.id}`)}
              chevron
            />
          </Group>
        </Section>
      ) : null}

      <Section title={`Release dates · ${regionName(settings.region)}`}>
        <Group>
          {releaseRow('Theatrical', 'In cinemas', releases?.theatrical)}
          {releaseRow('Digital', 'Buy, rent or stream', releases?.digital)}
          {releaseRow('Physical', 'Disc', releases?.physical)}
        </Group>
      </Section>

      <Section title={`Where to watch · ${settings.region}`}>
        <Providers providers={details?.['watch/providers']?.results[settings.region]?.flatrate ?? []} />
      </Section>

      {!tracked ? <Button title="Add to watchlist" onPress={() => add(false)} loading={busy} disabled={!name} /> : null}
    </Screen>
  );
}
