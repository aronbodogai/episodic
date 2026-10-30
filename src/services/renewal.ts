import { renewalStatus, type Renewal, type RenewalInput } from '@/core/renewal';
import type { TmdbTvDetails } from '@/tmdb/types';
import { tvmaze } from '@/tvmaze/client';

/** TMDB's side of `renewalStatus`, from the show's details. */
export function tmdbRenewalInput(details: TmdbTvDetails): Omit<RenewalInput, 'tvmaze'> {
  const last = details.last_episode_to_air;
  const next = details.next_episode_to_air;
  return {
    tmdbStatus: details.status,
    tmdbSeasons: details.seasons.filter((s) => s.season_number > 0).map((s) => ({ number: s.season_number, airDate: s.air_date || null })),
    lastAiredSeason: last?.season_number ?? null,
    airingNow: !!last && !!next && next.season_number === last.season_number,
  };
}

/**
 * TVmaze's status and seasons for the show, which often list a renewal TMDB hasn't picked up.
 * `knownId` is the TVmaze ID cached for air times, which saves the lookup. `renewal` is null when
 * TVmaze doesn't have the show or can't be reached: the status then comes from TMDB alone.
 */
export async function tvmazeRenewal(
  details: TmdbTvDetails,
  knownId: number | null,
): Promise<{ tvmazeId: number | null; renewal: RenewalInput['tvmaze'] }> {
  try {
    const tvmazeId = knownId ?? (await tvmaze.lookupShow({ tvdb: details.external_ids?.tvdb_id, imdb: details.external_ids?.imdb_id }));
    return { tvmazeId, renewal: tvmazeId === null ? null : await tvmaze.renewal(tvmazeId) };
  } catch (e) {
    if (__DEV__) console.warn(`Renewal for TMDB ${details.id} failed`, e);
    return { tvmazeId: knownId, renewal: null };
  }
}

/** Shows that are airing, ended or canceled don't need TVmaze to say what comes next. */
export function needsTvmazeRenewal(input: Omit<RenewalInput, 'tvmaze'>): boolean {
  return !input.airingNow && input.tmdbStatus !== 'Ended' && input.tmdbStatus !== 'Canceled';
}

/** The show's renewal status for the cache, plus its TVmaze ID when this call found it. */
export async function currentRenewal(
  details: TmdbTvDetails,
  knownId: number | null,
  today: string,
): Promise<{ tvmazeId: number | null; renewal: Renewal }> {
  const fromTmdb = tmdbRenewalInput(details);
  const { tvmazeId, renewal } = needsTvmazeRenewal(fromTmdb) ? await tvmazeRenewal(details, knownId) : { tvmazeId: knownId, renewal: null };
  return { tvmazeId, renewal: renewalStatus({ ...fromTmdb, tvmaze: renewal }, today) };
}
