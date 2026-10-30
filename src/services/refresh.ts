import type { SQLiteDatabase } from 'expo-sqlite';

import { carryAirStamps, matchAirStamps, needsAirTimes } from '@/core/airtime';
import { normalizeDate, toDateString, yearOf } from '@/core/dates';
import type { CatalogEpisode } from '@/core/types';
import { getEpisodes, getShow, saveMovie, saveShow, staleTitles } from '@/data/cache';
import { nowIso, refreshTitleMetadata } from '@/data/library';
import { mapLimit, tmdb } from '@/tmdb/client';
import { RELEASE_TYPE, type TmdbMovieDetails, type TmdbTvDetails } from '@/tmdb/types';
import { tvmaze } from '@/tvmaze/client';

import { currentRenewal } from './renewal';

/** Cached TMDB data older than this is fetched again. */
const MAX_AGE_HOURS = 12;

/**
 * Adds TVmaze air times to a show that has episodes airing around now. Never fails the refresh:
 * when TVmaze can't be reached, episodes keep the times cached before.
 */
async function withAirTimes(
  db: SQLiteDatabase,
  details: TmdbTvDetails,
  episodes: CatalogEpisode[],
  knownId: number | null,
): Promise<{ tvmazeId: number | null; episodes: CatalogEpisode[] }> {
  if (!needsAirTimes(episodes, toDateString(new Date()))) return { tvmazeId: knownId, episodes };
  try {
    const tvmazeId =
      knownId ?? (await tvmaze.lookupShow({ tvdb: details.external_ids?.tvdb_id, imdb: details.external_ids?.imdb_id }));
    if (tvmazeId === null) return { tvmazeId, episodes };
    const list = await tvmaze.episodes(tvmazeId);
    // Gone from TVmaze (shows are sometimes merged): look it up again next time.
    if (list === null) return { tvmazeId: null, episodes };
    return { tvmazeId, episodes: matchAirStamps(episodes, list) };
  } catch (e) {
    if (__DEV__) console.warn(`Air times for TMDB ${details.id} failed`, e);
    return { tvmazeId: knownId, episodes: carryAirStamps(episodes, await getEpisodes(db, details.id)) };
  }
}

export async function refreshShow(db: SQLiteDatabase, tmdbId: number): Promise<TmdbTvDetails> {
  const details = await tmdb.tvDetails(tmdbId);
  const seasonNumbers = details.seasons.map((s) => s.season_number);
  const seasons = seasonNumbers.length > 0 ? await tmdb.tvWithSeasons(tmdbId, seasonNumbers) : [];

  const fromTmdb: CatalogEpisode[] = seasons.flatMap((s) =>
    (s.episodes ?? []).map((e) => ({
      showId: tmdbId,
      season: e.season_number,
      episode: e.episode_number,
      name: e.name || null,
      airDate: normalizeDate(e.air_date),
      airStamp: null,
      episodeType: e.episode_type ?? null,
      runtime: e.runtime ?? null,
    })),
  );
  const cached = await getShow(db, tmdbId);
  const withTimes = await withAirTimes(db, details, fromTmdb, cached?.tvmazeId ?? null);
  const { episodes } = withTimes;
  const { tvmazeId, renewal } = await currentRenewal(details, withTimes.tvmazeId, toDateString(new Date()));

  await saveShow(
    db,
    {
      tmdbId,
      status: details.status,
      nextAirDate: normalizeDate(details.next_episode_to_air?.air_date),
      seasonCount: details.number_of_seasons,
      backdropPath: details.backdrop_path,
      overview: details.overview || null,
      genres: details.genres.map((g) => g.name),
      tvmazeId,
      renewal,
      refreshedAt: nowIso(),
    },
    episodes,
  );
  await refreshTitleMetadata(db, 'tv', tmdbId, {
    name: details.name,
    posterPath: details.poster_path,
    year: yearOf(details.first_air_date),
    imdbId: details.external_ids?.imdb_id ?? null,
  });
  return details;
}

/** Release dates for one country, by TMDB release type. */
export function regionReleases(details: TmdbMovieDetails, region: string) {
  const entry = details.release_dates?.results.find((r) => r.iso_3166_1 === region);
  const earliest = (...types: number[]) =>
    entry?.release_dates
      .filter((d) => types.includes(d.type))
      .map((d) => normalizeDate(d.release_date))
      .filter((d): d is string => d !== null)
      .sort()[0] ?? null;
  return {
    theatrical: earliest(RELEASE_TYPE.theatrical, RELEASE_TYPE.theatricalLimited),
    digital: earliest(RELEASE_TYPE.digital),
    physical: earliest(RELEASE_TYPE.physical),
  };
}

export async function refreshMovie(db: SQLiteDatabase, tmdbId: number, region: string): Promise<TmdbMovieDetails> {
  const details = await tmdb.movieDetails(tmdbId);
  await saveMovie(db, {
    tmdbId,
    region,
    ...regionReleases(details, region),
    runtime: details.runtime,
    genres: details.genres.map((g) => g.name),
    overview: details.overview || null,
    backdropPath: details.backdrop_path,
    refreshedAt: nowIso(),
  });
  await refreshTitleMetadata(db, 'movie', tmdbId, {
    name: details.title,
    posterPath: details.poster_path,
    year: yearOf(details.release_date),
    imdbId: details.imdb_id,
  });
  return details;
}

/** Refreshes every tracked title whose cache is old. Failures are counted, not thrown. */
export async function refreshStale(
  db: SQLiteDatabase,
  region: string,
  options: { force?: boolean } = {},
): Promise<{ refreshed: number; failed: number }> {
  const before = options.force
    ? new Date(Date.now() + 60_000).toISOString()
    : new Date(Date.now() - MAX_AGE_HOURS * 3_600_000).toISOString();
  const stale = await staleTitles(db, before, region);
  let failed = 0;
  await mapLimit(stale, 4, async (t) => {
    try {
      if (t.type === 'tv') await refreshShow(db, t.tmdbId);
      else await refreshMovie(db, t.tmdbId, region);
    } catch (e) {
      failed++;
      if (__DEV__) console.warn(`Refreshing ${t.type} ${t.tmdbId} failed`, e);
    }
  });
  return { refreshed: stale.length - failed, failed };
}
