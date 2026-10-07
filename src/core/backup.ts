import { normalizeDate } from './dates';
import { TITLE_STATES, type Library, type TitleState, type TrackedTitle, type WatchedEpisode } from './types';

/**
 * The backup file is also the wire format for nearby sync,
 * and its fields match the cloud tables, so moving between them is a straight copy.
 */

export const BACKUP_FORMAT = 'episodic-backup';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  region: string | null;
  app: string | null;
  titles: TrackedTitle[];
  episodes: WatchedEpisode[];
}

export interface BackupInclude {
  shows: boolean;
  movies: boolean;
  /** Watched episodes, plus watch dates and ratings on movies. */
  history: boolean;
}

export const INCLUDE_ALL: BackupInclude = { shows: true, movies: true, history: true };

export class BackupError extends Error {}

export function filterLibrary(library: Library, include: BackupInclude): Library {
  const titles = library.titles
    .filter((t) => (t.type === 'tv' ? include.shows : include.movies))
    .map((t) => (include.history ? t : { ...t, watchedAt: null, rating: null }));
  const episodes = include.shows && include.history ? library.episodes : [];
  return { titles, episodes };
}

export function buildBackup(
  library: Library,
  meta: { exportedAt: string; region: string | null; app: string | null; include?: BackupInclude },
): BackupFile {
  const filtered = filterLibrary(library, meta.include ?? INCLUDE_ALL);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: meta.exportedAt,
    region: meta.region,
    app: meta.app,
    titles: filtered.titles,
    episodes: filtered.episodes,
  };
}

export function serializeBackup(backup: BackupFile, pretty = true): string {
  return JSON.stringify(backup, null, pretty ? 2 : undefined);
}

/** Device clocks drift by seconds, not a day. */
const MAX_CLOCK_AHEAD_MS = 24 * 60 * 60 * 1000;

/**
 * A time more than a day ahead counts as now. The newest `updatedAt` wins every merge, so a
 * record from a broken clock or a crafted file would otherwise beat every later edit.
 */
function isoOr(value: unknown, fallback: string, now: number): string {
  if (typeof value !== 'string') return fallback;
  const t = Date.parse(value);
  if (Number.isNaN(t)) return fallback;
  return new Date(t > now + MAX_CLOCK_AHEAD_MS ? now : t).toISOString();
}

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function readTitle(raw: unknown, fallbackTime: string, now: number): TrackedTitle | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const type = r.type === 'tv' || r.type === 'movie' ? r.type : null;
  const tmdbId = positiveInt(r.tmdbId);
  if (!type || !tmdbId || typeof r.name !== 'string') return null;
  const rating =
    typeof r.rating === 'number' && r.rating >= 0.5 && r.rating <= 5 ? Math.round(r.rating * 2) / 2 : null;
  return {
    type,
    tmdbId,
    imdbId: typeof r.imdbId === 'string' && /^tt\d+$/.test(r.imdbId) ? r.imdbId : null,
    name: r.name,
    posterPath: typeof r.posterPath === 'string' ? r.posterPath : null,
    year: positiveInt(r.year),
    state: TITLE_STATES.includes(r.state as TitleState) ? (r.state as TitleState) : 'planned',
    remind: typeof r.remind === 'boolean' ? r.remind : true,
    rating,
    watchedAt: normalizeDate(r.watchedAt),
    addedAt: isoOr(r.addedAt, fallbackTime, now),
    updatedAt: isoOr(r.updatedAt, fallbackTime, now),
    deleted: r.deleted === true,
  };
}

function readEpisode(raw: unknown, fallbackTime: string, now: number): WatchedEpisode | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const showId = positiveInt(r.showId);
  const season = nonNegativeInt(r.season);
  const episode = nonNegativeInt(r.episode);
  if (!showId || season === null || episode === null) return null;
  return {
    showId,
    season,
    episode,
    watchedAt: isoOr(r.watchedAt, fallbackTime, now),
    updatedAt: isoOr(r.updatedAt, fallbackTime, now),
    deleted: r.deleted === true,
  };
}

/** Parses and checks a backup. Bad entries are skipped and counted rather than failing the whole file. */
export function parseBackup(text: string, now = Date.now()): { backup: BackupFile; skipped: number } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError("This file isn't valid JSON, so it can't be an Episodic backup.");
  }
  if (!data || typeof data !== 'object' || (data as { format?: unknown }).format !== BACKUP_FORMAT) {
    throw new BackupError("This file isn't an Episodic backup.");
  }
  const d = data as Record<string, unknown>;
  const version = typeof d.version === 'number' ? d.version : 0;
  if (version < 1 || version > BACKUP_VERSION) {
    throw new BackupError(
      version > BACKUP_VERSION
        ? 'This backup comes from a newer version of Episodic. Update the app and try again.'
        : 'This backup has an unknown version number.',
    );
  }
  const exportedAt = isoOr(d.exportedAt, new Date(0).toISOString(), now);
  const rawTitles = Array.isArray(d.titles) ? d.titles : [];
  const rawEpisodes = Array.isArray(d.episodes) ? d.episodes : [];
  const titles = rawTitles.map((t) => readTitle(t, exportedAt, now)).filter((t): t is TrackedTitle => t !== null);
  const episodes = rawEpisodes
    .map((e) => readEpisode(e, exportedAt, now))
    .filter((e): e is WatchedEpisode => e !== null);

  return {
    backup: {
      format: BACKUP_FORMAT,
      version,
      exportedAt,
      region: typeof d.region === 'string' ? d.region : null,
      app: typeof d.app === 'string' ? d.app : null,
      titles,
      episodes,
    },
    skipped: rawTitles.length - titles.length + (rawEpisodes.length - episodes.length),
  };
}
