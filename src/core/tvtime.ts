import { parseCsv } from './csv';
import type { TitleState } from './types';

/**
 * TV Time's data export (Settings → Privacy → request your data) is a zip of about 70 CSVs.
 * Two of them hold the library:
 * - `tracking-prod-records-v2.csv`: every watched episode, and one record per show with its status.
 * - `tracking-prod-records.csv`: the older tracker, the only one with movies.
 * Shows and episodes carry TheTVDB IDs. Movies carry only a name and, sometimes, a release date.
 */
export const TV_TIME_FILES = ['tracking-prod-records-v2.csv', 'tracking-prod-records.csv'] as const;

export function isTvTimeFile(name: string): boolean {
  const base = name.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return (TV_TIME_FILES as readonly string[]).includes(base);
}

export interface TvTimeShow {
  tvdbId: number;
  name: string;
  state: TitleState;
}

export interface TvTimeEpisode {
  showTvdbId: number;
  tvdbId: number;
  /** TheTVDB's numbering, which TMDB doesn't always share. */
  season: number;
  episode: number;
  /** ISO timestamp. */
  watchedAt: string;
}

export interface TvTimeMovie {
  name: string;
  year: number | null;
  state: 'completed' | 'planned';
  /** Calendar date (YYYY-MM-DD). */
  watchedDate: string | null;
}

export interface TvTimeExport {
  shows: TvTimeShow[];
  episodes: TvTimeEpisode[];
  movies: TvTimeMovie[];
}

type Record_ = Record<string, string>;

function records(text: string): Record_[] {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return body.map((row) => Object.fromEntries(keys.map((k, i) => [k, (row[i] ?? '').trim()])));
}

function positiveInt(value: string | undefined): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function nonNegativeInt(value: string | undefined): number | null {
  const n = Number(value);
  return value !== '' && Number.isInteger(n) && n >= 0 ? n : null;
}

/** TV Time writes UTC times as "2024-02-05 00:05:33". */
function isoFromUtc(value: string | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(value ?? '');
  if (!m || m[1].startsWith('0001')) return null;
  const d = new Date(`${m[1]}T${m[2]}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "watch-date-1650618558" (seconds) or a bare number of seconds. */
function isoFromEpochKey(value: string | undefined): string | null {
  const seconds = Number(/(\d{9,})$/.exec(value ?? '')?.[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

function showState(r: Record_, episodes: number): TitleState | null {
  const followed = r.is_followed !== 'false';
  if (!followed) return episodes > 0 ? 'dropped' : null;
  // TV Time's "archive" is its "stopped watching"; "watch later" takes a show out of the watch list.
  if (r.is_archived === 'true') return 'dropped';
  if (r.is_for_later === 'true' || episodes === 0) return 'planned';
  return 'watching';
}

/** Reads the TV Time files it knows and ignores the rest. */
export function parseTvTime(files: readonly { name: string; text: string }[]): TvTimeExport {
  const byName = new Map(files.map((f) => [f.name.split(/[\\/]/).pop()!.toLowerCase(), f.text]));
  const v2 = records(byName.get('tracking-prod-records-v2.csv') ?? '');
  const v1 = records(byName.get('tracking-prod-records.csv') ?? '');

  // Episodes: v2 has every watch; the old tracker's are a subset, kept for exports that predate v2.
  // Specials TheTVDB never numbered (episode 0, like Breaking Bad's minisodes) can't be placed on TMDB.
  const episodes = new Map<number, TvTimeEpisode>();
  const showNames = new Map<number, string>();
  const addEpisode = (e: TvTimeEpisode | null, showName: string) => {
    if (!e) return;
    showNames.set(e.showTvdbId, showNames.get(e.showTvdbId) || showName);
    const prev = episodes.get(e.tvdbId);
    if (!prev || e.watchedAt < prev.watchedAt) episodes.set(e.tvdbId, e);
  };
  for (const r of v2) {
    if (!r.key?.startsWith('watch-episode-')) continue;
    const showTvdbId = positiveInt(r.s_id);
    const tvdbId = positiveInt(r.ep_id);
    const season = nonNegativeInt(r.s_no);
    const episode = positiveInt(r.ep_no);
    const watchedAt = isoFromUtc(r.created_at);
    addEpisode(
      showTvdbId && tvdbId && season !== null && episode && watchedAt ? { showTvdbId, tvdbId, season, episode, watchedAt } : null,
      r.series_name,
    );
  }
  for (const r of v1) {
    if (r.type !== 'watch' || r.entity_type !== 'episode') continue;
    const showTvdbId = positiveInt(r.series_id);
    const tvdbId = positiveInt(r.episode_id);
    const season = nonNegativeInt(r.season_number);
    const episode = positiveInt(r.episode_number);
    const watchedAt = isoFromEpochKey(r.watch_date) ?? isoFromUtc(r.created_at);
    addEpisode(
      showTvdbId && tvdbId && season !== null && episode && watchedAt ? { showTvdbId, tvdbId, season, episode, watchedAt } : null,
      r.series_name,
    );
  }

  const episodeCounts = new Map<number, number>();
  for (const e of episodes.values()) episodeCounts.set(e.showTvdbId, (episodeCounts.get(e.showTvdbId) ?? 0) + 1);

  const shows = new Map<number, TvTimeShow>();
  for (const r of v2) {
    if (!r.key?.startsWith('user-series-')) continue;
    const tvdbId = positiveInt(r.s_id);
    if (!tvdbId) continue;
    const state = showState(r, episodeCounts.get(tvdbId) ?? 0);
    if (state) shows.set(tvdbId, { tvdbId, name: r.series_name || showNames.get(tvdbId) || '', state });
  }
  // Watched shows without a status record are still in the library.
  for (const [tvdbId, name] of showNames) {
    if (!shows.has(tvdbId)) shows.set(tvdbId, { tvdbId, name, state: 'watching' });
  }

  return {
    shows: [...shows.values()],
    episodes: [...episodes.values()].filter((e) => shows.has(e.showTvdbId)),
    movies: parseMovies(v1),
  };
}

function parseMovies(v1: Record_[]): TvTimeMovie[] {
  type Entry = { name: string; year: number | null; watched: boolean; watchedDate: string | null };
  const movies = new Map<string, Entry>();
  let watchedIds = new Set<string>();

  for (const r of v1) {
    if (r['type-uuid-n'] === 'count-watch-movie') {
      watchedIds = new Set((r.watches ?? '').replace(/[[\]]/g, ' ').split(/\s+/).filter(Boolean));
      continue;
    }
    if (r.entity_type !== 'movie' || !r.uuid || !r.movie_name) continue;
    const entry = movies.get(r.uuid) ?? { name: r.movie_name, year: null, watched: false, watchedDate: null };
    // A release date of 0001-01-01 means TV Time didn't know it.
    const year = Number(r.release_date?.slice(0, 4));
    if (year > 1800) entry.year = year;
    if (r.type === 'watch') {
      entry.watched = true;
      const at = isoFromEpochKey(r.watch_date_range_key) ?? isoFromEpochKey(r.watch_date) ?? isoFromUtc(r.created_at);
      if (at) entry.watchedDate = at.slice(0, 10);
    }
    movies.set(r.uuid, entry);
  }
  return [...movies.entries()].map(([uuid, m]) => {
    const watched = m.watched || watchedIds.has(uuid);
    return { name: m.name, year: m.year, state: watched ? 'completed' : 'planned', watchedDate: watched ? m.watchedDate : null };
  });
}

/** Where an episode lands on TMDB. `showId: null` means whichever show its TV Time show matched. */
export interface EpisodeTarget {
  showId: number | null;
  season: number;
  episode: number;
}

/** TMDB's numbering for a TheTVDB episode ID, or null when TMDB doesn't link the two. */
export type EpisodeLookup = (tvdbEpisodeId: number) => Promise<{ showId: number; season: number; episode: number } | null>;

/**
 * Maps one show's watched episodes in one TheTVDB season to TMDB numbering, looking up as few as it can.
 * Most seasons are numbered the same on both, which the last watched episode confirms. Anime is often
 * split differently (one TheTVDB season is two TMDB seasons, or the numbering carries on), which
 * shows up as a constant offset between the first and last. Anything else is looked up one by one.
 * Episodes TMDB doesn't link keep TheTVDB's numbers, which are right for most shows.
 */
export async function mapSeasonEpisodes(
  episodes: readonly Pick<TvTimeEpisode, 'tvdbId' | 'season' | 'episode'>[],
  showId: number | null,
  lookup: EpisodeLookup,
): Promise<Map<number, EpisodeTarget>> {
  const sorted = [...episodes].sort((a, b) => a.episode - b.episode);
  const result = new Map<number, EpisodeTarget>();
  if (sorted.length === 0) return result;
  const asIs = (e: (typeof sorted)[number]): EpisodeTarget => ({ showId, season: e.season, episode: e.episode });
  const unchanged = (hit: Awaited<ReturnType<EpisodeLookup>>, e: (typeof sorted)[number]) =>
    hit !== null && showId !== null && hit.showId === showId && hit.season === e.season && hit.episode === e.episode;

  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const lastHit = await lookup(last.tvdbId);
  if (unchanged(lastHit, last)) {
    for (const e of sorted) result.set(e.tvdbId, asIs(e));
    return result;
  }
  const firstHit = first === last ? lastHit : await lookup(first.tvdbId);
  if (
    lastHit &&
    firstHit &&
    lastHit.showId === firstHit.showId &&
    lastHit.season === firstHit.season &&
    lastHit.episode - last.episode === firstHit.episode - first.episode
  ) {
    const offset = lastHit.episode - last.episode;
    for (const e of sorted) result.set(e.tvdbId, { showId: lastHit.showId, season: lastHit.season, episode: e.episode + offset });
    return result;
  }
  if (!lastHit && (!firstHit || unchanged(firstHit, first))) {
    for (const e of sorted) result.set(e.tvdbId, asIs(e));
    return result;
  }
  const hits = new Map<number, NonNullable<Awaited<ReturnType<EpisodeLookup>>>>();
  for (const e of sorted) {
    const hit = e === first ? firstHit : e === last ? lastHit : await lookup(e.tvdbId);
    if (hit) hits.set(e.tvdbId, hit);
  }
  // An episode TMDB doesn't link moves like its nearest linked neighbour: in Money Heist,
  // TheTVDB's part 3 is TMDB's season 2, but TMDB links only its last episode.
  const linked = sorted.filter((e) => hits.has(e.tvdbId));
  for (const e of sorted) {
    const hit = hits.get(e.tvdbId);
    if (hit) {
      result.set(e.tvdbId, hit);
      continue;
    }
    const near = linked.reduce((best, n) => (Math.abs(n.episode - e.episode) < Math.abs(best.episode - e.episode) ? n : best));
    const anchor = hits.get(near.tvdbId)!;
    const episode = e.episode + anchor.episode - near.episode;
    result.set(e.tvdbId, episode >= 1 ? { showId: anchor.showId, season: anchor.season, episode } : asIs(e));
  }
  return result;
}

/** TheTVDB tells same-named shows apart with a suffix: "Reign (2013)", "MasterChef (US)". */
export function splitShowName(name: string): { title: string; year: number | null } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(name.trim());
  if (!m) return { title: name.trim(), year: null };
  const year = /^\d{4}$/.test(m[2]) ? Number(m[2]) : null;
  return { title: m[1], year };
}
