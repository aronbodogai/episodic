import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { formatAirTime, formatDate } from '@/components/format';
import { showMenu } from '@/components/menu';
import { SyncIndicator } from '@/components/sync-indicator';
import { Button, CheckCircle, EmptyState, Group, Notice, Pill, Row, Screen, Txt } from '@/components/ui';
import { airDay } from '@/core/airtime';
import { normalizeDate, toDateString, yearOf } from '@/core/dates';
import { episodesUpTo, isAired, seKey, showProgress } from '@/core/progress';
import type { CatalogEpisode } from '@/core/types';
import { getEpisodes } from '@/data/cache';
import { getTitle, watchedSet } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';

export default function SeasonScreen() {
  const params = useLocalSearchParams<{ id: string; season: string }>();
  const tmdbId = Number(params.id);
  const season = Number(params.season);
  const actions = useLibraryActions();
  const today = toDateString(new Date());
  const [live, setLive] = useState<CatalogEpisode[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data } = useLibraryQuery(async (db) => {
    const title = await getTitle(db, 'tv', tmdbId);
    return {
      tracked: title !== null && !title.deleted,
      all: await getEpisodes(db, tmdbId),
      watched: await watchedSet(db, tmdbId),
    };
  }, `${tmdbId}:${season}`);

  const cached = data?.all.filter((e) => e.season === season) ?? [];

  useEffect(() => {
    if (!data || cached.length > 0) return;
    // Not tracked yet, so nothing cached: load this season from TMDB.
    tmdb.tvWithSeasons(tmdbId, [season]).then(
      ([s]) =>
        setLive(
          (s?.episodes ?? []).map((e) => ({
            showId: tmdbId,
            season: e.season_number,
            episode: e.episode_number,
            name: e.name || null,
            airDate: normalizeDate(e.air_date),
            airStamp: null,
            episodeType: e.episode_type ?? null,
            runtime: e.runtime ?? null,
          })),
        ),
      (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load this season."),
    );
  }, [data, cached.length, tmdbId, season]);

  const episodes = cached.length > 0 ? cached : (live ?? []);
  const watched = data?.watched ?? new Set<string>();
  const next = data ? showProgress(data.all, watched, today).next : null;

  async function ensureTracked() {
    if (data?.tracked) return;
    const details = await tmdb.tvDetails(tmdbId);
    await actions.track({
      type: 'tv',
      tmdbId,
      name: details.name,
      posterPath: details.poster_path,
      year: yearOf(details.first_air_date),
      imdbId: details.external_ids?.imdb_id ?? null,
    });
  }

  async function mark(list: readonly CatalogEpisode[], value: boolean) {
    try {
      await ensureTracked();
      await actions.setWatched(tmdbId, list, value);
    } catch (e) {
      showMenu("Couldn't update", e instanceof Error ? e.message : 'Try again.');
    }
  }

  function markUpTo(e: CatalogEpisode) {
    const list = episodesUpTo(data?.all.length ? data.all : episodes, e.season, e.episode);
    showMenu('Mark watched up to here?', `Marks ${list.length} episodes as watched.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Mark watched', onPress: () => mark(list, true) },
    ]);
  }

  const aired = episodes.filter((e) => isAired(e, today));
  const allAiredWatched = aired.length > 0 && aired.every((e) => watched.has(seKey(e.season, e.episode)));

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: season === 0 ? 'Specials' : `Season ${season}`,
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {aired.length > 0 ? (
                <Button
                  small
                  variant="plain"
                  title={allAiredWatched ? 'Unmark all' : 'Mark all watched'}
                  onPress={() => mark(aired, !allAiredWatched)}
                />
              ) : null}
              <SyncIndicator inHeader />
            </View>
          ),
        }}
      />
      {error ? <Notice text={error} tone="error" /> : null}
      {data && live && episodes.length === 0 ? (
        <EmptyState title="No episodes listed" message="TMDB hasn't listed episodes for this season yet." />
      ) : null}
      {episodes.length > 0 ? (
        <Group>
          {episodes.map((e) => {
            const isWatched = watched.has(seKey(e.season, e.episode));
            const hasAired = isAired(e, today);
            const isNext = next?.season === e.season && next.episode === e.episode;
            const day = airDay(e);
            return (
              <Row
                key={e.episode}
                onLongPress={() => markUpTo(e)}
                interactiveLeft
                left={
                  <CheckCircle
                    checked={isWatched}
                    label={`Episode ${e.episode} watched`}
                    onPress={() => mark([e], !isWatched)}
                  />
                }
                title={`E${e.episode} · ${e.name ?? 'Untitled'}`}
                subtitle={
                  !day
                    ? 'Not dated yet'
                    : e.airStamp && !hasAired
                      ? `${formatDate(day)} at ${formatAirTime(e.airStamp)}`
                      : formatDate(day)
                }
                disabled={!hasAired && !isWatched}
                right={
                  isNext ? (
                    <Pill label="Up next" />
                  ) : !hasAired ? (
                    <Txt variant="footnote" color="textSecondary">
                      Upcoming
                    </Txt>
                  ) : undefined
                }
              />
            );
          })}
        </Group>
      ) : null}
      {episodes.length > 0 ? (
        <Txt variant="footnote" color="textSecondary">
          Long-press an episode to mark everything up to it.
        </Txt>
      ) : null}
    </Screen>
  );
}
