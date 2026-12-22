import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatAirTime, formatDay, formatDate, formatTime, plural, renewalLabel, stateLabel } from '@/components/format';
import { showMenu } from '@/components/menu';
import { goBack } from '@/components/nav';
import {
  chooseState,
  confirmReminders,
  PlexRow,
  ReportRow,
  Providers,
  TitleColumns,
  TitleHeader,
  TitleHero,
  wideTitleScreen,
} from '@/components/title-parts';
import { Button, CheckCircle, Group, Icon, Notice, ProgressBar, Row, Screen, Section, ToggleRow, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { airDay } from '@/core/airtime';
import { normalizeDate, toDateString, yearOf } from '@/core/dates';
import { compareSeasons, formatEpisodeCode, isAired, seasonProgress, seKey, type SeasonProgress } from '@/core/progress';
import { announcedSeasons, renewalStatus, type RenewalInput } from '@/core/renewal';
import type { CatalogEpisode } from '@/core/types';
import { getEpisodes, getShow } from '@/data/cache';
import { getTitle, watchedSet } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { useTheme } from '@/hooks/use-theme';
import { useWideLayout } from '@/hooks/use-wide-layout';
import { PLEX_ENABLED } from '@/services/config';
import { needsTvmazeRenewal, tmdbRenewalInput, tvmazeRenewal } from '@/services/renewal';
import { useAppState, useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbTvDetails } from '@/tmdb/types';

/** Season cards per row on wide windows. */
const SEASON_COLUMNS = 3;

/** "today", "tomorrow at 03:00" or "on Wed, Oct 14". */
function airsOn(e: Pick<CatalogEpisode, 'airDate' | 'airStamp'>, today: string): string | null {
  const day = airDay(e);
  if (!day) return null;
  const when = formatDay(day, today);
  const relative = when === 'Today' || when === 'Tomorrow' ? when.toLowerCase() : `on ${when}`;
  return e.airStamp ? `${relative} at ${formatAirTime(e.airStamp)}` : relative;
}

/** Hasn't started: nothing aired and no date in the past. Listed, but there's nothing to open yet. */
function isUpcoming(s: SeasonProgress, today: string): boolean {
  return s.season > 0 && s.aired === 0 && (!s.firstAirDate || s.firstAirDate > today);
}

function seasonName(s: SeasonProgress): string {
  return s.season === 0 ? 'Specials' : `Season ${s.season}`;
}

/** "10 episodes · 2024". */
function seasonSummary(s: SeasonProgress): string {
  return [plural(s.total, 'episode'), yearOf(s.firstAirDate)].filter(Boolean).join(' · ');
}

/** What's said under a season's name, when its watched count doesn't say enough. */
function seasonNote(s: SeasonProgress, today: string): string | undefined {
  if (s.season === 0) return `${s.total} episodes · not counted`;
  if (s.aired > 0) return undefined;
  if (!s.firstAirDate) return s.total > 0 ? 'Not dated yet' : 'Confirmed, no date yet';
  return s.firstAirDate > today ? `Starts ${formatDate(s.firstAirDate)}` : seasonSummary(s);
}

export default function ShowScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tmdbId = Number(id);
  const { settings } = useAppState();
  const actions = useLibraryActions();
  const wide = useWideLayout();
  const today = toDateString(new Date());
  const [details, setDetails] = useState<TmdbTvDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data } = useLibraryQuery(async (db) => {
    const title = await getTitle(db, 'tv', tmdbId);
    return {
      title: title && !title.deleted ? title : null,
      show: await getShow(db, tmdbId),
      episodes: await getEpisodes(db, tmdbId),
      watched: await watchedSet(db, tmdbId),
    };
  }, `${tmdbId}:${today}`);

  useEffect(() => {
    tmdb.tvDetails(tmdbId).then(setDetails, (e: unknown) => setError(e instanceof Error ? e.message : 'Could not load this show.'));
  }, [tmdbId]);

  // TVmaze lists renewals TMDB is often slow to pick up. Waits for the cache, whose TVmaze ID saves a lookup,
  // and skips shows that are airing or over, where TMDB alone is enough.
  const fromTmdb = details ? tmdbRenewalInput(details) : null;
  const knownTvmazeId = data ? (data.show?.tvmazeId ?? null) : undefined;
  const askTvmaze = !!fromTmdb && needsTvmazeRenewal(fromTmdb);
  const [fromTvmaze, setFromTvmaze] = useState<RenewalInput['tvmaze']>(null);
  useEffect(() => {
    if (!details || !askTvmaze || knownTvmazeId === undefined) return;
    let cancelled = false;
    tvmazeRenewal(details, knownTvmazeId).then((r) => {
      if (!cancelled) setFromTvmaze(r.renewal);
    });
    return () => {
      cancelled = true;
    };
  }, [details, askTvmaze, knownTvmazeId]);
  const renewalInput = fromTmdb ? { ...fromTmdb, tvmaze: fromTvmaze } : null;
  const renewal = renewalInput ? renewalLabel(renewalStatus(renewalInput, today)) : null;

  const tracked = data?.title ?? null;
  const name = details?.name ?? tracked?.name ?? '';
  const year = yearOf(details?.first_air_date) ?? tracked?.year ?? null;
  const genres = details?.genres.map((g) => g.name) ?? data?.show?.genres ?? [];
  const status = details?.status ?? data?.show?.status ?? null;
  const next = details?.next_episode_to_air ?? null;
  // The cached copy of the next episode has its TVmaze air time, when there is one.
  const nextAirs = next
    ? airsOn(
        data?.episodes.find((e) => e.season === next.season_number && e.episode === next.episode_number) ?? {
          airDate: normalizeDate(next.air_date),
          airStamp: null,
        },
        today,
      )
    : null;

  const listed: SeasonProgress[] =
    data && data.episodes.length > 0
      ? seasonProgress(data.episodes, data.watched, today)
      : (details?.seasons ?? []).map((s) => ({
          season: s.season_number,
          total: s.episode_count,
          aired: 0,
          watched: 0,
          firstAirDate: s.air_date,
        }));
  // A confirmed season often has no episodes listed yet, so it's added from the announcement.
  const seasons = [
    ...listed,
    ...(renewalInput ? announcedSeasons(renewalInput, today) : [])
      .filter((a) => !listed.some((s) => s.season === a.number))
      .map((a) => ({ season: a.number, total: 0, aired: 0, watched: 0, firstAirDate: a.airDate })),
  ].sort(compareSeasons);
  const regular = seasons.filter((s) => s.season > 0);
  const watchedCount = regular.reduce((n, s) => n + s.watched, 0);
  const airedCount = regular.reduce((n, s) => n + s.aired, 0);

  async function track() {
    setBusy(true);
    try {
      await actions.track({
        type: 'tv',
        tmdbId,
        name,
        posterPath: details?.poster_path ?? null,
        year,
        imdbId: details?.external_ids?.imdb_id ?? null,
      });
    } finally {
      setBusy(false);
    }
  }

  async function setRemind(value: boolean) {
    if (value && !(await confirmReminders())) return;
    await actions.update('tv', tmdbId, { remind: value });
  }

  const openSeason = (s: SeasonProgress) => router.push(`/tv/${tmdbId}/season/${s.season}`);

  /** Whether every aired episode of the season is watched, or null when nothing has aired to mark. */
  function seasonDone(s: SeasonProgress): boolean | null {
    const aired = data?.episodes.filter((e) => e.season === s.season && isAired(e, today)) ?? [];
    return aired.length > 0 ? aired.every((e) => data?.watched.has(seKey(e.season, e.episode))) : null;
  }

  /** Marks every aired episode of the season watched, or unmarks them when they all are. */
  async function toggleSeason(s: SeasonProgress) {
    const aired = data?.episodes.filter((e) => e.season === s.season && isAired(e, today)) ?? [];
    try {
      if (!tracked) await track();
      await actions.setWatched(tmdbId, aired, !seasonDone(s));
    } catch (e) {
      showMenu("Couldn't update", e instanceof Error ? e.message : 'Try again.');
    }
  }
  const meta = [year, genres.slice(0, 2).join(', '), details ? plural(details.number_of_seasons, 'season') : null].filter(Boolean).join(' · ');
  const statusLine = next && nextAirs ? `${formatEpisodeCode(next.season_number, next.episode_number)} airs ${nextAirs}` : (renewal ?? status);
  const errorNotice = error && !data?.title ? <Notice text={error} tone="error" /> : null;

  const statusRow = tracked ? (
    <Row
      title="Status"
      value={stateLabel(tracked.state, 'tv')}
      chevron
      onPress={() =>
        chooseState(
          'tv',
          tracked.state,
          (state) => actions.update('tv', tmdbId, { state }),
          () => {
            actions.remove('tv', tmdbId);
            goBack('/');
          },
        )
      }
    />
  ) : null;
  const remindRow = tracked ? (
    <ToggleRow
      title="Remind me"
      subtitle={`In the ${formatTime(settings.digestHour, settings.digestMinute)} digest when episodes air`}
      value={tracked.remind}
      onValueChange={setRemind}
    />
  ) : null;
  const whereToWatch = (
    <Section title={`Where to watch · ${settings.region}`}>
      <Providers type="tv" tmdbId={tmdbId} region={settings.region} watch={details?.['watch/providers']?.results[settings.region]} />
    </Section>
  );

  if (wide) {
    const facts = [
      { label: 'Network', value: details?.networks?.[0]?.name },
      { label: 'First aired', value: details?.first_air_date ? formatDate(details.first_air_date) : null },
      { label: 'Episodes', value: details?.number_of_episodes ? String(details.number_of_episodes) : null },
      { label: 'Status', value: status },
    ].filter((f): f is { label: string; value: string } => !!f.value);
    return (
      <Screen contentStyle={wideTitleScreen}>
        <Stack.Screen options={{ title: name }} />
        {errorNotice}
        <TitleHero
          name={name}
          posterPath={details?.poster_path ?? tracked?.posterPath}
          backdropPath={details?.backdrop_path}
          meta={meta}
          status={statusLine}
          overview={details?.overview}
          progress={
            tracked && airedCount > 0
              ? { value: watchedCount / airedCount, label: `${watchedCount} of ${plural(airedCount, 'episode')} watched` }
              : undefined
          }
          actions={tracked ? [] : [{ title: 'Track this show', onPress: track, loading: busy, disabled: !name }]}
        />
        <TitleColumns
          main={
            seasons.length > 0 ? (
              <Section title="Seasons">
                <SeasonGrid seasons={seasons} today={today} onOpen={openSeason} done={seasonDone} onToggle={toggleSeason} />
              </Section>
            ) : null
          }
          side={
            <>
              {tracked || PLEX_ENABLED ? (
                <Group>
                  {statusRow}
                  {remindRow}
                  {PLEX_ENABLED ? <PlexRow kind="tv" tmdbId={tmdbId} /> : null}
                </Group>
              ) : null}
              {whereToWatch}
              {facts.length > 0 ? (
                <Section title="Details">
                  <Group>
                    {facts.map((f) => (
                      <Row key={f.label} title={f.label} value={f.value} />
                    ))}
                  </Group>
                </Section>
              ) : null}
              <ReportRow type="tv" tmdbId={tmdbId} name={name} />
            </>
          }
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: name }} />
      {errorNotice}
      <TitleHeader name={name} posterPath={details?.poster_path ?? tracked?.posterPath} meta={meta} status={statusLine} />

      {tracked ? (
        <Group>
          {statusRow}
          {remindRow}
        </Group>
      ) : (
        <Button title="Track this show" onPress={track} loading={busy} disabled={!name} />
      )}

      <Group>
        <PlexRow kind="tv" tmdbId={tmdbId} />
      </Group>

      {details?.overview ? <Txt color="textSecondary">{details.overview}</Txt> : null}

      {whereToWatch}

      {seasons.length > 0 ? (
        <Section title="Seasons">
          <Group>
            {seasons.map((s) => {
              const upcoming = isUpcoming(s, today);
              const done = seasonDone(s);
              return (
                <Row
                  key={s.season}
                  interactiveLeft
                  left={
                    done === null ? undefined : (
                      <CheckCircle checked={done} label={`${seasonName(s)} watched`} onPress={() => toggleSeason(s)} />
                    )
                  }
                  onPress={upcoming ? undefined : () => openSeason(s)}
                  chevron={!upcoming}
                  disabled={upcoming}
                  title={seasonName(s)}
                  subtitle={seasonNote(s, today)}
                  value={s.aired > 0 && s.season !== 0 ? `${s.watched}/${s.aired}` : undefined}
                />
              );
            })}
          </Group>
          {tracked && airedCount > 0 ? <ProgressBar value={watchedCount / airedCount} /> : null}
        </Section>
      ) : null}

      <ReportRow type="tv" tmdbId={tmdbId} name={name} />
    </Screen>
  );
}

/**
 * Seasons as cards, each with its own progress and a check that marks the whole season.
 * Upcoming ones are greyed out and can't be opened.
 */
function SeasonGrid({
  seasons,
  today,
  onOpen,
  done,
  onToggle,
}: {
  seasons: SeasonProgress[];
  today: string;
  onOpen: (s: SeasonProgress) => void;
  done: (s: SeasonProgress) => boolean | null;
  onToggle: (s: SeasonProgress) => void;
}) {
  const theme = useTheme();
  const rows = Array.from({ length: Math.ceil(seasons.length / SEASON_COLUMNS) }, (_, i) =>
    seasons.slice(i * SEASON_COLUMNS, (i + 1) * SEASON_COLUMNS),
  );
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <View key={row[0].season} style={styles.gridRow}>
          {row.map((s) => {
            const upcoming = isUpcoming(s, today);
            const check = done(s);
            const body = (
              <>
                <View style={styles.cardTitle}>
                  <Txt variant="headline" numberOfLines={1} style={{ flex: 1 }}>
                    {seasonName(s)}
                  </Txt>
                  {upcoming ? null : <Icon name="chevron.right" size={13} color="textSecondary" />}
                </View>
                <Txt variant="footnote" color="textSecondary" numberOfLines={2}>
                  {seasonNote(s, today) ?? seasonSummary(s)}
                </Txt>
                {s.aired > 0 && s.season !== 0 ? (
                  <View style={[styles.cardProgress, check !== null && styles.besideCheck]}>
                    <ProgressBar value={s.watched / s.aired} />
                    <Txt variant="footnote" color="textSecondary">
                      {s.watched === s.aired ? `All ${s.aired} watched` : `${s.watched} of ${s.aired} watched`}
                    </Txt>
                  </View>
                ) : null}
              </>
            );
            return upcoming ? (
              <View
                key={s.season}
                style={[
                  styles.card,
                  styles.cardMain,
                  styles.upcomingCard,
                  { backgroundColor: theme.backgroundElement, borderColor: theme.line },
                ]}>
                {body}
              </View>
            ) : (
              // The check sits beside the card's button, not inside it, so it marks without opening the season.
              <View key={s.season} style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
                <Pressable
                  onPress={() => onOpen(s)}
                  role="button"
                  style={({ pressed }) => [styles.cardMain, pressed && { opacity: 0.6 }]}>
                  {body}
                </Pressable>
                {check === null ? null : (
                  <View style={styles.cardCheck}>
                    <CheckCircle size={24} checked={check} label={`${seasonName(s)} watched`} onPress={() => onToggle(s)} />
                  </View>
                )}
              </View>
            );
          })}
          {/* Empty cells keep the last row's cards the same width as the rest. */}
          {Array.from({ length: SEASON_COLUMNS - row.length }, (_, i) => (
            <View key={`empty-${i}`} style={styles.gridFiller} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 12 },
  gridRow: { flexDirection: 'row', gap: 12 },
  gridFiller: { flex: 1 },
  card: { flex: 1, minWidth: 0, borderRadius: 14 },
  cardMain: { flex: 1, padding: Spacing.three, gap: Spacing.one },
  upcomingCard: { opacity: 0.55, borderWidth: 1, borderStyle: 'dashed' },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  cardProgress: { gap: 6, marginTop: 'auto', paddingTop: Spacing.two },
  besideCheck: { paddingRight: 24 + Spacing.two },
  cardCheck: { position: 'absolute', right: Spacing.three, bottom: Spacing.three },
});
