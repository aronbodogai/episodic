import { router } from 'expo-router';
import { Pressable } from 'react-native';

import { formatDay } from '@/components/format';
import { Badge, EmptyState, Group, Icon, Poster, Row, Screen, Section, Txt } from '@/components/ui';
import { addDays, toDateString } from '@/core/dates';
import { HORIZON_DAYS } from '@/core/digest';
import { formatEpisodeCode } from '@/core/progress';
import { upcomingEpisodes, upcomingMovies } from '@/data/cache';
import { PLUS_ENABLED } from '@/services/config';
import { useLibraryQuery } from '@/state/app-state';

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
  const today = toDateString(new Date());

  const { data } = useLibraryQuery(async (db) => {
    const until = addDays(today, HORIZON_DAYS);
    const episodes = await upcomingEpisodes(db, today, until);
    const movies = await upcomingMovies(db, today, until);
    const items: Item[] = [
      ...episodes.map((e) => ({
        key: `ep-${e.showId}-${e.season}-${e.episode}`,
        date: e.airDate!,
        title: e.showName,
        detail: `${formatEpisodeCode(e.season, e.episode)}${e.episode === 1 ? ' · Season premiere' : e.episodeType === 'finale' ? ' · Season finale' : e.name ? ` · ${e.name}` : ''}`,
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
    return [...byDate.entries()];
  }, today);

  return (
    <Screen
      title="Upcoming"
      headerRight={
        PLUS_ENABLED ? (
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
      {data && data.length === 0 ? (
        <EmptyState
          title="Nothing dated yet"
          message="Air dates for the shows and movies you track appear here as soon as TMDB has them."
        />
      ) : null}
      {(data ?? []).map(([date, items]) => (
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
    </Screen>
  );
}
