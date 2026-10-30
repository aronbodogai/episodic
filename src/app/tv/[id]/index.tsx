import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { formatAirTime, formatDay, formatDate, renewalLabel, stateLabel } from '@/components/format';
import { goBack } from '@/components/nav';
import { chooseState, confirmReminders, PlexRow, Providers, TitleHeader } from '@/components/title-parts';
import { Button, Group, Notice, ProgressBar, Row, Screen, Section, ToggleRow, Txt } from '@/components/ui';
import { airDay } from '@/core/airtime';
import { normalizeDate, toDateString, yearOf } from '@/core/dates';
import { formatEpisodeCode, seasonProgress, type SeasonProgress } from '@/core/progress';
import { renewalStatus, type RenewalInput } from '@/core/renewal';
import type { CatalogEpisode } from '@/core/types';
import { getEpisodes, getShow } from '@/data/cache';
import { getTitle, watchedSet } from '@/data/library';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { tvmazeRenewal, tmdbRenewalInput } from '@/services/renewal';
import { useAppState, useLibraryQuery } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbTvDetails } from '@/tmdb/types';

/** "today", "tomorrow at 03:00" or "on Wed, Oct 14". */
function airsOn(e: Pick<CatalogEpisode, 'airDate' | 'airStamp'>, today: string): string | null {
  const day = airDay(e);
  if (!day) return null;
  const when = formatDay(day, today);
  const relative = when === 'Today' || when === 'Tomorrow' ? when.toLowerCase() : `on ${when}`;
  return e.airStamp ? `${relative} at ${formatAirTime(e.airStamp)}` : relative;
}

export default function ShowScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tmdbId = Number(id);
  const { settings } = useAppState();
  const actions = useLibraryActions();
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
  const askTvmaze = !!fromTmdb && !fromTmdb.airingNow && fromTmdb.tmdbStatus !== 'Ended' && fromTmdb.tmdbStatus !== 'Canceled';
  const [fromTvmaze, setFromTvmaze] = useState<RenewalInput['tvmaze']>(null);
  useEffect(() => {
    if (!details || !askTvmaze || knownTvmazeId === undefined) return;
    let cancelled = false;
    tvmazeRenewal(details, knownTvmazeId).then((r) => {
      if (!cancelled) setFromTvmaze(r);
    });
    return () => {
      cancelled = true;
    };
  }, [details, askTvmaze, knownTvmazeId]);
  const renewal = fromTmdb ? renewalLabel(renewalStatus({ ...fromTmdb, tvmaze: fromTvmaze }, today)) : null;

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

  const seasons: SeasonProgress[] =
    data && data.episodes.length > 0
      ? seasonProgress(data.episodes, data.watched, today)
      : (details?.seasons ?? []).map((s) => ({
          season: s.season_number,
          total: s.episode_count,
          aired: 0,
          watched: 0,
          firstAirDate: s.air_date,
        }));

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

  return (
    <Screen>
      <Stack.Screen options={{ title: name }} />
      {error && !data?.title ? <Notice text={error} tone="error" /> : null}
      <TitleHeader
        name={name}
        posterPath={details?.poster_path ?? tracked?.posterPath}
        meta={[year, genres.slice(0, 2).join(', '), details ? `${details.number_of_seasons} seasons` : null].filter(Boolean).join(' · ')}
        status={next && nextAirs ? `${formatEpisodeCode(next.season_number, next.episode_number)} airs ${nextAirs}` : (renewal ?? status)}
      />

      {tracked ? (
        <Group>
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
          <ToggleRow
            title="Remind me"
            subtitle={`In the ${String(settings.digestHour).padStart(2, '0')}:${String(settings.digestMinute).padStart(2, '0')} digest when episodes air`}
            value={tracked.remind}
            onValueChange={setRemind}
          />
        </Group>
      ) : (
        <Button title="Track this show" onPress={track} loading={busy} disabled={!name} />
      )}

      <Group>
        <PlexRow kind="tv" tmdbId={tmdbId} />
      </Group>

      {details?.overview ? <Txt color="textSecondary">{details.overview}</Txt> : null}

      <Section title={`Where to watch · ${settings.region}`}>
        <Providers providers={details?.['watch/providers']?.results[settings.region]?.flatrate ?? []} />
      </Section>

      {seasons.length > 0 ? (
        <Section title="Seasons">
          <Group>
            {seasons.map((s) => (
              <Row
                key={s.season}
                onPress={() => router.push(`/tv/${tmdbId}/season/${s.season}`)}
                chevron
                title={s.season === 0 ? 'Specials' : `Season ${s.season}`}
                subtitle={
                  s.season === 0
                    ? `${s.total} episodes · not counted`
                    : s.aired > 0
                      ? undefined
                      : s.firstAirDate
                        ? s.firstAirDate > today
                          ? `Starts ${formatDate(s.firstAirDate)}`
                          : `${s.total} episodes`
                        : 'Not dated yet'
                }
                value={s.aired > 0 && s.season !== 0 ? `${s.watched}/${s.aired}` : undefined}
              />
            ))}
          </Group>
          {tracked && seasons.some((s) => s.aired > 0) ? (
            <ProgressBar
              value={
                seasons.filter((s) => s.season > 0).reduce((n, s) => n + s.watched, 0) /
                Math.max(1, seasons.filter((s) => s.season > 0).reduce((n, s) => n + s.aired, 0))
              }
            />
          ) : null}
        </Section>
      ) : null}
    </Screen>
  );
}
