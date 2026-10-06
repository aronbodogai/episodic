import { pickNewer, stableStringify } from './merge';
import { episodeKey, titleKey, type Library, type TrackedTitle, type WatchedEpisode } from './types';

/**
 * Cloud sync for Plus: how library records look in Supabase (public.tracked and
 * public.watched_episodes, see supabase/migrations) and what a pull changes on the device.
 */

export interface CloudTitleRow {
  type: TrackedTitle['type'];
  tmdb_id: number;
  imdb_id: string | null;
  name: string;
  poster_path: string | null;
  year: number | null;
  state: TrackedTitle['state'];
  remind: boolean;
  rating: number | string | null;
  watched_at: string | null;
  added_at: string;
  updated_at: string;
  deleted: boolean;
}

export interface CloudEpisodeRow {
  show_id: number;
  season: number;
  episode: number;
  watched_at: string;
  updated_at: string;
  deleted: boolean;
}

/** Postgres answers with its own timestamp format; devices compare ISO strings with milliseconds. */
const iso = (value: string) => new Date(value).toISOString();

export function toCloudTitle(t: TrackedTitle): CloudTitleRow {
  return {
    type: t.type,
    tmdb_id: t.tmdbId,
    imdb_id: t.imdbId,
    name: t.name,
    poster_path: t.posterPath,
    year: t.year,
    state: t.state,
    remind: t.remind,
    rating: t.rating,
    watched_at: t.watchedAt,
    added_at: t.addedAt,
    updated_at: t.updatedAt,
    deleted: t.deleted,
  };
}

/** The exact shape the device stores, so merges compare like with like. */
export function fromCloudTitle(r: CloudTitleRow): TrackedTitle {
  return {
    type: r.type,
    tmdbId: r.tmdb_id,
    imdbId: r.imdb_id ?? null,
    name: r.name,
    posterPath: r.poster_path ?? null,
    year: r.year ?? null,
    state: r.state,
    remind: r.remind,
    rating: r.rating === null || r.rating === undefined ? null : Number(r.rating),
    watchedAt: r.watched_at ?? null,
    addedAt: iso(r.added_at),
    updatedAt: iso(r.updated_at),
    deleted: r.deleted,
  };
}

export function toCloudEpisode(e: WatchedEpisode): CloudEpisodeRow {
  return {
    show_id: e.showId,
    season: e.season,
    episode: e.episode,
    watched_at: e.watchedAt,
    updated_at: e.updatedAt,
    deleted: e.deleted,
  };
}

export function fromCloudEpisode(r: CloudEpisodeRow): WatchedEpisode {
  return {
    showId: r.show_id,
    season: r.season,
    episode: r.episode,
    watchedAt: iso(r.watched_at),
    updatedAt: iso(r.updated_at),
    deleted: r.deleted,
  };
}

/**
 * Sorts pulled records into those the device should take (new, or newer than its copy) and those
 * it already has (which only need marking as synced). Anything else is newer on the device and
 * stays unsynced, so the next push sends it.
 */
function sortPulled<T extends { updatedAt: string; deleted: boolean }>(
  local: readonly T[],
  remote: readonly T[],
  key: (t: T) => string,
): { adopt: T[]; confirm: T[] } {
  const mine = new Map(local.map((t) => [key(t), t]));
  const adopt: T[] = [];
  const confirm: T[] = [];
  for (const r of remote) {
    const l = mine.get(key(r));
    if (l && stableStringify(l) === stableStringify(r)) confirm.push(r);
    else if (!l || pickNewer(l, r) === r) adopt.push(r);
  }
  return { adopt, confirm };
}

export function planPull(local: Library, remote: Library): { adopt: Library; confirm: Library } {
  const titles = sortPulled(local.titles, remote.titles, titleKey);
  const episodes = sortPulled(local.episodes, remote.episodes, episodeKey);
  return {
    adopt: { titles: titles.adopt, episodes: episodes.adopt },
    confirm: { titles: titles.confirm, episodes: episodes.confirm },
  };
}
