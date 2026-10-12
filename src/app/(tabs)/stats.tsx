import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import type { View } from 'react-native';

import { plural } from '@/components/format';
import { BarRow, Chips, Columns, Heatmap, Hero, Tiles, dayLabel, monthLabel } from '@/components/stats-parts';
import { ShareCard } from '@/components/stats-share-card';
import { Button, EmptyState, Group, Notice, Poster, Row, Screen, Section, Segmented, Txt } from '@/components/ui';
import { toDateString } from '@/core/dates';
import {
  backlog,
  comparisons,
  completion,
  computeStats,
  formatDuration,
  formatTimes,
  project,
  shareSummary,
  watchEvents,
  watchYears,
  type Period,
  type ProjectionBasis,
} from '@/core/stats';
import { loadStatsInput } from '@/data/stats';
import { shareCard } from '@/services/share-card';
import { refreshStale } from '@/services/refresh';
import { useAppState, useLibraryQuery } from '@/state/app-state';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const STAR_LABELS = ['½', '1', '1½', '2', '2½', '3', '3½', '4', '4½', '5'];

export default function TimeMachineScreen() {
  const [period, setPeriod] = useState<Period>('all');
  const [basis, setBasis] = useState<ProjectionBasis>('recent');
  const [sharing, setSharing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const db = useSQLiteContext();
  const { settings, libraryChanged } = useAppState();
  const cardRef = useRef<View>(null);
  const today = toDateString(new Date());

  const { data } = useLibraryQuery(async (db) => {
    const input = await loadStatsInput(db, today);
    const events = watchEvents(input);
    return { input, events, years: watchYears(events), backlog: backlog(input), completion: completion(input.titles) };
  }, today);

  async function refresh() {
    setRefreshing(true);
    await refreshStale(db, settings.region, { force: true }).catch(() => {});
    libraryChanged();
    setRefreshing(false);
  }

  if (!data) return <Screen title="Time Machine">{null}</Screen>;

  const { input, events } = data;
  if (events.length === 0) {
    return (
      <Screen title="Time Machine">
        <EmptyState
          title="Nothing to travel through yet"
          message="Mark episodes and movies as watched and your watch time, streaks and projections show up here."
          actionTitle="Find something to watch"
          onAction={() => router.push('/search')}
        />
      </Screen>
    );
  }

  const stats = computeStats(input, events, period);
  const label = period === 'all' ? 'All time' : String(period);
  const projection = project(events, today, basis);
  const maxGenre = Math.max(1, ...stats.genres.map((g) => g.minutes));
  const heatWeeks = period === 'all' ? 26 : 53;
  const showHeatmapHint = period === 'all' ? 'The last 26 weeks.' : `Every week of ${period}.`;

  async function share() {
    setSharing(true);
    await shareCard(cardRef, `episodic-time-machine-${period}.png`, shareSummary(stats, label)).catch(() => {});
    setSharing(false);
  }

  return (
    <Screen title="Time Machine" refreshing={refreshing} onRefresh={refresh}>
      <Chips
        options={[{ value: 'all' as Period, label: 'All time' }, ...data.years.map((y) => ({ value: y as Period, label: String(y) }))]}
        value={period}
        onChange={setPeriod}
      />

      <Hero minutes={stats.totalMinutes} tvMinutes={stats.tvMinutes} movieMinutes={stats.movieMinutes} />

      <Tiles
        items={[
          { label: 'Episodes', value: stats.episodeCount.toLocaleString() },
          { label: 'Movies', value: stats.movieCount.toLocaleString() },
          { label: 'Days watching', value: stats.activeDays.toLocaleString() },
          { label: 'Per day on average', value: formatDuration(stats.minutesPerDay) },
        ]}
      />
      {stats.estimatedCount > 0 ? (
        <Notice
          text={`${plural(stats.estimatedCount, 'watch', 'watches')} had no runtime from TMDB yet, so they count at an average length. Pull down to fetch them.`}
        />
      ) : null}

      <Section
        title="Fast forward"
        footer={`An estimate: it keeps going at your pace of ${formatDuration(projection.minutesPerDay)} a day over the ${
          basis === 'recent' ? 'last 90 days' : 'last year'
        }${projection.basisDays < (basis === 'recent' ? 90 : 365) ? `, or since you started (${plural(projection.basisDays, 'day')})` : ''}.`}>
        <Segmented
          options={[
            { value: 'recent', label: 'Last 90 days' },
            { value: 'year', label: 'Last year' },
          ]}
          value={basis}
          onChange={setBasis}
        />
        <Group>
          {projection.projections.map((p) => (
            <Row
              key={p.years}
              title={`In ${p.years} years`}
              subtitle={`${p.endYear} · ${formatDuration(p.addedMinutes)} more`}
              value={formatDuration(p.totalMinutes)}
            />
          ))}
        </Group>
      </Section>

      <Section title="In perspective" footer={`${formatDuration(stats.totalMinutes)} is about…`}>
        <Group>
          {comparisons(stats.totalMinutes).map((c) => (
            <Row key={c.label} title={c.label} value={`× ${formatTimes(c.times)}`} />
          ))}
        </Group>
      </Section>

      <Section title="Rhythm">
        <Group>
          <Row title="Current streak" value={plural(stats.streaks.current, 'day')} />
          <Row title="Longest streak" value={plural(stats.streaks.longest, 'day')} />
          {stats.busiestMonth ? (
            <Row title="Busiest month" subtitle={monthLabel(stats.busiestMonth.month)} value={formatDuration(stats.busiestMonth.minutes)} />
          ) : null}
          {stats.busiestDay ? (
            <Row title="Busiest day" subtitle={dayLabel(stats.busiestDay.date)} value={formatDuration(stats.busiestDay.minutes)} />
          ) : null}
        </Group>
      </Section>

      <Section title="Weekdays" footer="Which days you watch the most.">
        <Columns items={stats.weekdays.map((value, i) => ({ label: WEEKDAYS[i], value }))} />
      </Section>

      <Section title="Activity" footer={showHeatmapHint}>
        <Heatmap perDay={stats.perDay} today={today} weeks={heatWeeks} />
      </Section>

      {stats.topShows.length > 0 ? (
        <Section title="Most watched shows">
          <Group>
            {stats.topShows.map((s) => (
              <Row
                key={s.tmdbId}
                onPress={() => router.push(`/tv/${s.tmdbId}`)}
                left={<Poster path={s.posterPath} title={s.name} width={34} />}
                title={s.name}
                subtitle={plural(s.episodes, 'episode')}
                value={formatDuration(s.minutes)}
              />
            ))}
          </Group>
        </Section>
      ) : null}

      {stats.genres.length > 0 ? (
        <Section title="Genres" footer="A title counts toward every genre it has.">
          <Group>
            {stats.genres.map((g) => (
              <BarRow key={g.genre} label={g.genre} fraction={g.minutes / maxGenre} value={formatDuration(g.minutes)} />
            ))}
          </Group>
        </Section>
      ) : null}

      {stats.ratings.count > 0 ? (
        <Section title="Movie ratings" footer={`${plural(stats.ratings.count, 'rated movie')}, averaging ${stats.ratings.average?.toFixed(1)} of 5 stars.`}>
          <Columns items={stats.ratings.distribution.map((value, i) => ({ label: STAR_LABELS[i], value }))} />
          <Group>
            {stats.ratings.best.map((m) => (
              <Row
                key={m.tmdbId}
                onPress={() => router.push(`/movie/${m.tmdbId}`)}
                left={<Poster path={m.posterPath} title={m.name} width={34} />}
                title={m.name}
                value={`${m.rating} ★`}
              />
            ))}
          </Group>
        </Section>
      ) : null}

      <Section title="Your library" footer="Shows and movies by where they stand.">
        <Group>
          <Row title="Shows finished" value={data.completion.tv.completed.toLocaleString()} />
          <Row title="Shows in progress" value={data.completion.tv.watching.toLocaleString()} />
          <Row title="Shows dropped" value={data.completion.tv.dropped.toLocaleString()} />
          <Row title="Movies watched" value={data.completion.movies.completed.toLocaleString()} />
          <Row
            title="Backlog"
            subtitle={`${plural(data.backlog.episodes, 'episode')} and ${plural(data.backlog.movies, 'movie')} still to watch`}
            value={formatDuration(data.backlog.minutes)}
          />
        </Group>
      </Section>

      <Section title="Share">
        <ShareCard ref={cardRef} stats={stats} label={label} />
        <Button title="Share this card" onPress={share} loading={sharing} />
      </Section>
      <Txt variant="footnote" color="textSecondary">
        Rewatches are not tracked, so every title counts once.
      </Txt>
    </Screen>
  );
}
