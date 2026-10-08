import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { franchiseName } from '@/components/format';
import { Button, EmptyState, Field, Group, Icon, Notice, Poster, Row, Screen, Section, Segmented } from '@/components/ui';
import { yearOf } from '@/core/dates';
import { titleKey, type MediaType } from '@/core/types';
import { activeTitles } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbCollectionSummary, TmdbKeyword, TmdbSearchResult } from '@/tmdb/types';

type Filter = 'all' | 'tv' | 'movie';

interface Result {
  type: MediaType;
  id: number;
  name: string;
  year: number | null;
  posterPath: string | null;
}

function toResult(r: TmdbSearchResult, fallbackType: MediaType): Result | null {
  const type = r.media_type === 'tv' || r.media_type === 'movie' ? r.media_type : r.media_type ? null : fallbackType;
  if (!type) return null;
  return {
    type,
    id: r.id,
    name: r.name ?? r.title ?? 'Untitled',
    year: yearOf(r.first_air_date ?? r.release_date),
    posterPath: r.poster_path,
  };
}

/**
 * Keywords that contain the search, closest first: "star trek" lists the keyword "star trek" before longer
 * ones, and skips keywords that only share a word with it.
 */
function franchiseMatches(keywords: readonly TmdbKeyword[], q: string): TmdbKeyword[] {
  const needle = q.toLowerCase();
  return keywords
    .filter((k) => k.name.toLowerCase().includes(needle))
    .sort((a, b) => a.name.length - b.name.length)
    .slice(0, 2);
}

export default function SearchScreen() {
  const actions = useLibraryActions();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [results, setResults] = useState<Result[]>([]);
  const [collections, setCollections] = useState<TmdbCollectionSummary[]>([]);
  const [franchises, setFranchises] = useState<TmdbKeyword[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const { data: tracked } = useLibraryQuery(async (db) => new Set((await activeTitles(db)).map(titleKey)));

  useEffect(() => {
    let cancelled = false;
    const q = query.trim();
    // Wait until typing pauses, then search.
    const timer = setTimeout(
      async () => {
        try {
          // A collection or franchise search that fails only hides its section; the titles still show.
          const [page, found, keywords] = await Promise.all([
            q ? tmdb.searchMulti(q) : tmdb.trendingTv(),
            q ? tmdb.searchCollection(q).then((p) => p.results, () => []) : [],
            q ? tmdb.searchKeyword(q).then((p) => p.results, () => []) : [],
          ]);
          if (cancelled) return;
          setResults(page.results.map((r) => toResult(r, 'tv')).filter((r): r is Result => r !== null));
          setCollections(found);
          setFranchises(franchiseMatches(keywords, q));
          setError(null);
        } catch (e) {
          if (!cancelled) setError(e instanceof Error ? e.message : 'Search failed.');
        }
      },
      q ? 300 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const shown = results.filter((r) => filter === 'all' || r.type === filter);
  // Collections group movies only, so they show under All and Movies.
  const shownCollections = filter === 'tv' ? [] : collections.slice(0, 3);

  async function track(r: Result) {
    const key = titleKey({ type: r.type, tmdbId: r.id });
    setBusyKey(key);
    try {
      await actions.track({ type: r.type, tmdbId: r.id, name: r.name, posterPath: r.posterPath, year: r.year });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Screen title="Search">
      <Field
        value={query}
        onChangeText={setQuery}
        placeholder="Shows and movies"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        accessibilityLabel="Search shows and movies"
      />
      <Segmented
        options={[
          { value: 'all', label: 'All' },
          { value: 'tv', label: 'Shows' },
          { value: 'movie', label: 'Movies' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {error ? <Notice text={error} tone="error" /> : null}
      {!error && query.trim() && shown.length === 0 && shownCollections.length === 0 && franchises.length === 0 ? (
        <EmptyState title="No matches" message="Try the original title, or check the spelling." />
      ) : null}
      {franchises.length > 0 ? (
        <Section title="Franchises">
          <Group>
            {franchises.map((k) => (
              <Row
                key={k.id}
                onPress={() => router.push(`/franchise/${k.id}`)}
                left={<Icon name="square.stack" size={22} color="tint" />}
                title={franchiseName(k.name)}
                subtitle="Shows and movies · pick which to add"
                chevron
              />
            ))}
          </Group>
        </Section>
      ) : null}
      {shownCollections.length > 0 ? (
        <Section title="Collections">
          <Group>
            {shownCollections.map((c) => (
              <Row
                key={c.id}
                onPress={() => router.push(`/collection/${c.id}`)}
                left={<Poster path={c.poster_path} title={c.name} width={40} />}
                title={c.name}
                subtitle="Movie series · add every movie at once"
                chevron
              />
            ))}
          </Group>
        </Section>
      ) : null}
      {shown.length > 0 ? (
        <Section title={query.trim() ? 'Results' : 'Trending this week'}>
          <Group>
            {shown.map((r) => {
              const key = titleKey({ type: r.type, tmdbId: r.id });
              const isTracked = tracked?.has(key) ?? false;
              return (
                <Row
                  key={key}
                  onPress={() => router.push(r.type === 'tv' ? `/tv/${r.id}` : `/movie/${r.id}`)}
                  left={<Poster path={r.posterPath} title={r.name} width={40} />}
                  title={r.name}
                  subtitle={[r.type === 'tv' ? 'Show' : 'Movie', r.year].filter(Boolean).join(' · ')}
                  right={
                    <Button
                      small
                      variant={isTracked ? 'plain' : 'secondary'}
                      title={isTracked ? (r.type === 'tv' ? 'Tracking' : 'On watchlist') : r.type === 'tv' ? 'Track' : 'Watchlist'}
                      disabled={isTracked}
                      loading={busyKey === key}
                      onPress={() => track(r)}
                    />
                  }
                />
              );
            })}
          </Group>
        </Section>
      ) : null}
    </Screen>
  );
}
