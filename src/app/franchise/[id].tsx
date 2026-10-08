import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { franchiseName, plural, stateLabel } from '@/components/format';
import { TitleHeader } from '@/components/title-parts';
import { Button, CheckCircle, EmptyState, Group, Notice, Poster, Row, Screen, Section, Txt } from '@/components/ui';
import { normalizeDate, toDateString, yearOf } from '@/core/dates';
import { titleKey, type MediaType, type TrackedTitle } from '@/core/types';
import { activeTitles, type TrackInput } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbSearchResult } from '@/tmdb/types';

interface Item {
  type: MediaType;
  tmdbId: number;
  name: string;
  date: string | null;
  posterPath: string | null;
}

interface Franchise {
  name: string;
  posterPath: string | null;
  shows: Item[];
  movies: Item[];
}

const UNTICK_HINT = "Anyone can tag a title, so untick spin-offs, documentaries or parodies you don't want.";

/** Oldest first, with titles that have no date yet at the end. */
function inDateOrder(type: MediaType, results: readonly TmdbSearchResult[]): Item[] {
  return results
    .map((r) => ({
      type,
      tmdbId: r.id,
      name: r.name ?? r.title ?? 'Untitled',
      date: normalizeDate(r.first_air_date ?? r.release_date),
      posterPath: r.poster_path,
    }))
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
}

/** Shows go in as Planned, so a whole franchise doesn't fill Up next. */
function toTrackInput(item: Item): TrackInput {
  return { type: item.type, tmdbId: item.tmdbId, name: item.name, posterPath: item.posterPath, year: yearOf(item.date), state: 'planned' };
}

function statusLabel(t: TrackedTitle): string {
  return t.type === 'movie' && t.state === 'planned' ? 'On watchlist' : stateLabel(t.state, t.type);
}

export default function FranchiseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const keywordId = Number(id);
  const actions = useLibraryActions();
  const today = toDateString(new Date());
  const [franchise, setFranchise] = useState<Franchise | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Everything starts ticked, because keywords can catch a stray parody or documentary: the person unticks those.
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const { data: library } = useLibraryQuery(async (db) => new Map((await activeTitles(db)).map((t) => [titleKey(t), t])));

  useEffect(() => {
    Promise.all([tmdb.keyword(keywordId), tmdb.discoverByKeyword('tv', keywordId), tmdb.discoverByKeyword('movie', keywordId)]).then(
      ([keyword, shows, movies]) =>
        setFranchise({
          name: franchiseName(keyword.name),
          // Discover lists the most popular first, so its first poster is the most recognisable one.
          posterPath: shows[0]?.poster_path ?? movies[0]?.poster_path ?? null,
          shows: inDateOrder('tv', shows),
          movies: inDateOrder('movie', movies),
        }),
      (e: unknown) => setError(e instanceof Error ? e.message : 'Could not load this franchise.'),
    );
  }, [keywordId]);

  const all = franchise ? [...franchise.shows, ...franchise.movies] : [];
  const keyOf = (item: Item) => titleKey({ type: item.type, tmdbId: item.tmdbId });
  // Titles already in the library keep their status: adding again would reset it.
  const missing = library ? all.filter((item) => !library.has(keyOf(item))) : [];
  const chosen = missing.filter((item) => !unticked.has(keyOf(item)));
  const addTitle =
    missing.length === 0 ? 'All in your library' : chosen.length === 0 ? 'Nothing ticked' : `Add ${chosen.length} to your library`;

  function toggle(item: Item) {
    setUnticked((current) => {
      const next = new Set(current);
      if (next.has(keyOf(item))) next.delete(keyOf(item));
      else next.add(keyOf(item));
      return next;
    });
  }

  async function addChosen() {
    setBusy(true);
    try {
      await actions.trackAll(chosen.map(toTrackInput));
    } finally {
      setBusy(false);
    }
  }

  const rows = (items: Item[]) => (
    <Group>
      {items.map((item) => {
        const key = keyOf(item);
        const tracked = library?.get(key);
        const year = yearOf(item.date);
        const when = !item.date ? 'Date not announced' : item.date <= today ? `${year}` : `Coming ${year}`;
        return (
          <Row
            key={key}
            onPress={() => router.push(item.type === 'tv' ? `/tv/${item.tmdbId}` : `/movie/${item.tmdbId}`)}
            left={<Poster path={item.posterPath} title={item.name} width={40} />}
            title={item.name}
            numberOfLines={2}
            subtitle={when}
            right={
              tracked ? (
                <Txt variant="footnote" color="textSecondary">
                  {statusLabel(tracked)}
                </Txt>
              ) : library ? (
                <CheckCircle checked={!unticked.has(key)} label={`Add ${item.name}`} onPress={() => toggle(item)} />
              ) : undefined
            }
          />
        );
      })}
    </Group>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: franchise?.name ?? '' }} />
      {error ? <Notice text={error} tone="error" /> : null}
      {franchise && all.length === 0 ? (
        <EmptyState title="Nothing tagged yet" message="No shows or movies on TMDB carry this keyword." />
      ) : null}
      {franchise && all.length > 0 ? (
        <>
          <TitleHeader
            name={franchise.name}
            posterPath={franchise.posterPath}
            meta={[
              franchise.shows.length > 0 ? plural(franchise.shows.length, 'show') : null,
              franchise.movies.length > 0 ? plural(franchise.movies.length, 'movie') : null,
            ]
              .filter(Boolean)
              .join(' · ')}
            status={library && missing.length < all.length ? `${all.length - missing.length} of ${all.length} in your library` : null}
          />

          {library ? (
            <Button
              title={addTitle}
              onPress={addChosen}
              loading={busy}
              disabled={chosen.length === 0}
            />
          ) : null}

          <Txt variant="footnote" color="textSecondary">
            {`Everything tagged “${franchise.name}” on TMDB. ${UNTICK_HINT}`}
          </Txt>

          {franchise.shows.length > 0 ? (
            <Section
              title="Shows"
              footer="Shows go in as Planned: their new episodes show in Upcoming, and they join Up next when you set them to Watching.">
              {rows(franchise.shows)}
            </Section>
          ) : null}

          {franchise.movies.length > 0 ? (
            <Section title="Movies" footer="Movies go on your watchlist.">
              {rows(franchise.movies)}
            </Section>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
