import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { openCalendarMenu } from '@/components/calendar-menu';
import { formatAirTime, formatDate, formatDay } from '@/components/format';
import { Badge, EmptyState, Group, Icon, Poster, Row, Screen, Section, Txt } from '@/components/ui';
import { addDays, toDateString } from '@/core/dates';
import { HORIZON_DAYS } from '@/core/digest';
import { formatEpisodeCode } from '@/core/progress';
import { confirmedShows, upcomingEpisodes, upcomingMovies } from '@/data/cache';
import { calendarFeedConfigured } from '@/services/calendar';
import { PLUS_ENABLED } from '@/services/config';
import { useAppState, useLibraryQuery } from '@/state/app-state';

interface Item {
  key: string;
  date: string;
  title: string;
  detail: string;
  posterPath: string | null;
  remind: boolean;
  href: `/tv/${number}` | `/movie/${number}`;
}

export default function UpcomingScreen() {
  const db = useSQLiteContext();
  const { plus } = useAppState();
  const [opening, setOpening] = useState(false);
  const today = toDateString(new Date());

  const { data } = useLibraryQuery(async (db) => {
    const until = addDays(today, HORIZON_DAYS);
    const episodes = await upcomingEpisodes(db, today, until);
    const movies = await upcomingMovies(db, today, until);
    const items: Item[] = [
      ...episodes.map((e) => ({
        key: `ep-${e.showId}-${e.season}-${e.episode}`,
        date: e.day,
        title: e.showName,
        detail: `${formatEpisodeCode(e.season, e.episode)}${e.airStamp ? ` · ${formatAirTime(e.airStamp)}` : ''}${e.episode === 1 ? ' · Season premiere' : e.episodeType === 'finale' ? ' · Season finale' : e.name ? ` · ${e.name}` : ''}`,
        posterPath: e.posterPath,
        remind: e.remind,
        href: `/tv/${e.showId}` as const,
      })),
      ...movies.map((m) => ({
        key: `mv-${m.tmdbId}-${m.kind}`,
        date: m.date,
        title: m.name,
        detail: m.kind === 'digital' ? 'Digital release' : 'In cinemas',
        posterPath: m.posterPath,
        remind: m.remind && m.kind === 'digital',
        href: `/movie/${m.tmdbId}` as const,
      })),
    ];
    const byDate = new Map<string, Item[]>();
    for (const item of items.sort((a, b) => a.date.localeCompare(b.date))) {
      byDate.set(item.date, [...(byDate.get(item.date) ?? []), item]);
    }
    // Shows whose next season is confirmed but not on the calendar yet, because it has no date or starts later.
    const listed = new Set(episodes.map((e) => e.showId));
    const confirmed = (await confirmedShows(db)).filter((s) => !listed.has(s.showId) && (s.date === null || s.date >= today));
    return { days: [...byDate.entries()], confirmed };
  }, today);

  async function addToCalendar() {
    setOpening(true);
    await openCalendarMenu(db);
    setOpening(false);
  }

  return (
    <Screen
      title="Upcoming"
      headerRight={
        plus && calendarFeedConfigured() ? (
          <Pressable onPress={addToCalendar} disabled={opening} accessibilityRole="button">
            <Txt variant="subhead" color={opening ? 'textSecondary' : 'tint'}>
              {opening ? 'Getting your link…' : 'Add to calendar'}
            </Txt>
          </Pressable>
        ) : PLUS_ENABLED ? (
          <Pressable
            onPress={() => router.push('/plans')}
            accessibilityRole="button"
            accessibilityLabel="Subscribe in your calendar, a Plus feature"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Txt variant="subhead" color="tint">
              Subscribe
            </Txt>
            <Badge label="PLUS" />
          </Pressable>
        ) : undefined
      }>
      {data && data.days.length === 0 && data.confirmed.length === 0 ? (
        <EmptyState
          title="Nothing dated yet"
          message="Air dates for the shows and movies you track appear here as soon as TMDB has them."
        />
      ) : null}
      {(data?.days ?? []).map(([date, items]) => (
        <Section key={date} title={formatDay(date, today)}>
          <Group>
            {items.map((item) => (
              <Row
                key={item.key}
                onPress={() => router.push(item.href)}
                left={<Poster path={item.posterPath} title={item.title} width={34} />}
                title={item.title}
                subtitle={
                  <Txt variant="mono" color="textSecondary" numberOfLines={1}>
                    {item.detail}
                  </Txt>
                }
                right={item.remind ? <Icon name="bell.fill" size={14} color="textSecondary" /> : undefined}
              />
            ))}
          </Group>
        </Section>
      ))}
      {data && data.confirmed.length > 0 ? (
        <Section title="Confirmed, coming later">
          <Group>
            {data.confirmed.map((s) => (
              <Row
                key={s.showId}
                onPress={() => router.push(`/tv/${s.showId}`)}
                left={<Poster path={s.posterPath} title={s.name} width={34} />}
                title={s.name}
                subtitle={
                  <Txt variant="mono" color="textSecondary" numberOfLines={1}>
                    {s.date ? `Season ${s.season} · ${formatDate(s.date)}` : `Season ${s.season} · no date yet`}
                  </Txt>
                }
              />
            ))}
          </Group>
        </Section>
      ) : null}
    </Screen>
  );
}
