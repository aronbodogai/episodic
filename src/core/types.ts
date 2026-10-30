/**
 * Domain types shared by the app, sync, import and export.
 * Everything in `src/core` is plain TypeScript with no React Native imports,
 * so it runs in unit tests and in any future server-side sync code.
 */

export type MediaType = 'tv' | 'movie';

export type TitleState = 'watching' | 'planned' | 'completed' | 'dropped';

export const TITLE_STATES: readonly TitleState[] = ['watching', 'planned', 'completed', 'dropped'];

/** A show or movie in the person's library. Removal is a tombstone (`deleted: true`) so it syncs. */
export interface TrackedTitle {
  type: MediaType;
  tmdbId: number;
  imdbId: string | null;
  name: string;
  posterPath: string | null;
  year: number | null;
  state: TitleState;
  /** Reminders on for this title. */
  remind: boolean;
  /** Movies only: half stars from 0.5 to 5. */
  rating: number | null;
  /** Movies only: calendar date (YYYY-MM-DD) the movie was watched. */
  watchedAt: string | null;
  addedAt: string;
  /** ISO timestamp of the last change. Newest change wins when merging. */
  updatedAt: string;
  deleted: boolean;
}

/** A watched mark for one episode. Unwatching keeps the row as a tombstone. */
export interface WatchedEpisode {
  showId: number;
  season: number;
  episode: number;
  watchedAt: string;
  updatedAt: string;
  deleted: boolean;
}

export interface Library {
  titles: TrackedTitle[];
  episodes: WatchedEpisode[];
}

/** An episode as cached from TMDB. `airDate` is the original network's local date, without a time. */
export interface CatalogEpisode {
  showId: number;
  season: number;
  episode: number;
  name: string | null;
  airDate: string | null;
  /**
   * When the episode airs, as a UTC ISO timestamp from TVmaze, if TVmaze knows the time.
   * Use `airDay` (core/airtime.ts) for the local date rather than `airDate`.
   */
  airStamp: string | null;
  /** TMDB `episode_type`, for example "standard", "mid_season" or "finale". */
  episodeType: string | null;
  /** Minutes, when TMDB knows it. */
  runtime: number | null;
}

export function titleKey(t: Pick<TrackedTitle, 'type' | 'tmdbId'>): string {
  return `${t.type}:${t.tmdbId}`;
}

export function episodeKey(e: Pick<WatchedEpisode, 'showId' | 'season' | 'episode'>): string {
  return `${e.showId}:${e.season}:${e.episode}`;
}

export function emptyLibrary(): Library {
  return { titles: [], episodes: [] };
}
