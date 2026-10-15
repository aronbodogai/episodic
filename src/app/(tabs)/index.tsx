import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';

import { formatAirDay, plural } from '@/components/format';
import { CheckCircle, EmptyState, Group, Poster, Row, Screen, Section, Txt } from '@/components/ui';
import { toDateString } from '@/core/dates';
import { formatEpisodeCode, showProgress, type ShowProgress } from '@/core/progress';
import type { TrackedTitle } from '@/core/types';
import { allEpisodes } from '@/data/cache';
import { activeTitles, allWatched } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { refreshStale } from '@/services/refresh';
import { useAppState, useLibraryQuery } from '@/state/app-state';

interface Entry {
  show: TrackedTitle;
  progress: ShowProgress;
  cached: boolean;
}

function detail(entry: Entry, today: string): string {
  const { progress } = entry;
  if (!entry.cached) return 'Loading episodes…';
  if (progress.next) {
    return progress.remainingInSeason > 1
      ? `${progress.remainingInSeason} left in season ${progress.next.season}`
      : progress.toCatchUp > 1
        ? `${plural(progress.toCatchUp, 'episode')} to catch up`
        : 'Last aired episode';
  }
  const airs = progress.upcoming ? formatAirDay(progress.upcoming, today) : null;
  if (progress.upcoming && airs) {
    return `${formatEpisodeCode(progress.upcoming.season, progress.upcoming.episode)} · ${airs}`;
  }
  return 'No new episodes announced';
}

export default function UpNextScreen() {
  const db = useSQLiteContext();
  const { settings, libraryChanged } = useAppState();
  const actions = useLibraryActions();
  const [refreshing, setRefreshing] = useState(false);
  const today = toDateString(new Date());

  const { data } = useLibraryQuery(async (db) => {
    const shows = (await activeTitles(db, 'tv')).filter((s) => s.state === 'watching');
    const episodes = await allEpisodes(db);
    const watched = await allWatched(db);
    return shows.map((show) => ({
      show,
      cached: episodes.has(show.tmdbId),
      progress: showProgress(episodes.get(show.tmdbId) ?? [], watched.get(show.tmdbId) ?? new Set(), today),
    }));
  }, today);

  const entries = data ?? [];
  const continuing = entries.filter((e) => e.progress.next && e.progress.watchedCount > 0);
  const notStarted = entries.filter((e) => e.progress.next && e.progress.watchedCount === 0);
  const caughtUp = entries.filter((e) => !e.progress.next);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await refreshStale(db, settings.region, { force: true });
      libraryChanged();
    } finally {
      setRefreshing(false);
    }
  }

  function renderEntry(entry: Entry) {
    const next = entry.progress.next;
    return (
      <Row
        key={entry.show.tmdbId}
        onPress={() => router.push(`/tv/${entry.show.tmdbId}`)}
        left={<Poster path={entry.show.posterPath} title={entry.show.name} width={40} />}
        title={entry.show.name}
        subtitle={
          <View>
            {next ? (
              <Txt variant="mono" numberOfLines={1}>
                {formatEpisodeCode(next.season, next.episode)}
                {next.name ? ` · ${next.name}` : ''}
              </Txt>
            ) : null}
            <Txt variant="footnote" color="textSecondary" numberOfLines={1}>
              {detail(entry, today)}
            </Txt>
          </View>
        }
        right={
          next ? (
            <CheckCircle
              checked={false}
              label={`Mark ${formatEpisodeCode(next.season, next.episode)} watched`}
              onPress={() => actions.setWatched(entry.show.tmdbId, [next], true)}
            />
          ) : undefined
        }
      />
    );
  }

  return (
    <Screen title="Up next" refreshing={refreshing} onRefresh={onRefresh}>
      {data && entries.length === 0 ? (
        <EmptyState
          title="Nothing to watch yet"
          message="Track a show and its next episode shows up here."
          actionTitle="Find a show"
          onAction={() => router.push('/search')}
        />
      ) : null}
      {continuing.length > 0 ? (
        <Section title="Continue watching">
          <Group>{continuing.map(renderEntry)}</Group>
        </Section>
      ) : null}
      {notStarted.length > 0 ? (
        <Section title="Not started">
          <Group>{notStarted.map(renderEntry)}</Group>
        </Section>
      ) : null}
      {caughtUp.length > 0 ? (
        <Section title="Caught up">
          <Group>{caughtUp.map(renderEntry)}</Group>
        </Section>
      ) : null}
    </Screen>
  );
}
