import type { SQLiteDatabase } from 'expo-sqlite';

import { seKey } from '@/core/progress';
import type { Library, MediaType, TitleState, TrackedTitle, WatchedEpisode } from '@/core/types';

import { inTransaction } from './db';

type TitleRow = {
  type: MediaType;
  tmdb_id: number;
  imdb_id: string | null;
  name: string;
  poster_path: string | null;
  year: number | null;
  state: TitleState;
  remind: number;
  rating: number | null;
  watched_at: string | null;
  added_at: string;
  updated_at: string;
  deleted: number;
};

type WatchedRow = {
  show_id: number;
  season: number;
  episode: number;
  watched_at: string;
  updated_at: string;
  deleted: number;
};

function toTitle(r: TitleRow): TrackedTitle {
  return {
    type: r.type,
    tmdbId: r.tmdb_id,
    imdbId: r.imdb_id,
    name: r.name,
    posterPath: r.poster_path,
    year: r.year,
    state: r.state,
    remind: r.remind === 1,
    rating: r.rating,
    watchedAt: r.watched_at,
    addedAt: r.added_at,
    updatedAt: r.updated_at,
    deleted: r.deleted === 1,
  };
}

function toEpisode(r: WatchedRow): WatchedEpisode {
  return {
    showId: r.show_id,
    season: r.season,
    episode: r.episode,
    watchedAt: r.watched_at,
    updatedAt: r.updated_at,
    deleted: r.deleted === 1,
  };
}

// Every write marks the row unsynced (synced = 0), except records pulled from the cloud,
// which arrive in step with it. Those only replace a row that hasn't changed since (updated_at).
const UPSERT_TITLE = `
INSERT INTO titles (type, tmdb_id, imdb_id, name, poster_path, year, state, remind, rating, watched_at, added_at, updated_at, deleted, synced)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
ON CONFLICT (type, tmdb_id) DO UPDATE SET
  imdb_id = excluded.imdb_id, name = excluded.name, poster_path = excluded.poster_path, year = excluded.year,
  state = excluded.state, remind = excluded.remind, rating = excluded.rating, watched_at = excluded.watched_at,
  added_at = excluded.added_at, updated_at = excluded.updated_at, deleted = excluded.deleted, synced = 0`;

const UPSERT_WATCHED = `
INSERT INTO watched (show_id, season, episode, watched_at, updated_at, deleted, synced)
VALUES (?, ?, ?, ?, ?, ?, 0)
ON CONFLICT (show_id, season, episode) DO UPDATE SET
  watched_at = excluded.watched_at, updated_at = excluded.updated_at, deleted = excluded.deleted, synced = 0`;

const ADOPT_TITLE = `
INSERT INTO titles (type, tmdb_id, imdb_id, name, poster_path, year, state, remind, rating, watched_at, added_at, updated_at, deleted, synced)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
ON CONFLICT (type, tmdb_id) DO UPDATE SET
  imdb_id = excluded.imdb_id, name = excluded.name, poster_path = excluded.poster_path, year = excluded.year,
  state = excluded.state, remind = excluded.remind, rating = excluded.rating, watched_at = excluded.watched_at,
  added_at = excluded.added_at, updated_at = excluded.updated_at, deleted = excluded.deleted, synced = 1
WHERE titles.updated_at <= excluded.updated_at`;

const ADOPT_WATCHED = `
INSERT INTO watched (show_id, season, episode, watched_at, updated_at, deleted, synced)
VALUES (?, ?, ?, ?, ?, ?, 1)
ON CONFLICT (show_id, season, episode) DO UPDATE SET
  watched_at = excluded.watched_at, updated_at = excluded.updated_at, deleted = excluded.deleted, synced = 1
WHERE watched.updated_at <= excluded.updated_at`;

function titleParams(t: TrackedTitle) {
  return [
    t.type,
    t.tmdbId,
    t.imdbId,
    t.name,
    t.posterPath,
    t.year,
    t.state,
    t.remind ? 1 : 0,
    t.rating,
    t.watchedAt,
    t.addedAt,
    t.updatedAt,
    t.deleted ? 1 : 0,
  ];
}

function watchedParams(e: WatchedEpisode) {
  return [e.showId, e.season, e.episode, e.watchedAt, e.updatedAt, e.deleted ? 1 : 0];
}

export const nowIso = () => new Date().toISOString();

/** Everything, tombstones included: the input for merges, sync and backups. */
export async function loadLibrary(db: SQLiteDatabase): Promise<Library> {
  const titles = await db.getAllAsync<TitleRow>('SELECT * FROM titles');
  const episodes = await db.getAllAsync<WatchedRow>('SELECT * FROM watched');
  return { titles: titles.map(toTitle), episodes: episodes.map(toEpisode) };
}

/**
 * Writes a merged library in one transaction. `fromCloud` is for records a cloud pull brought:
 * they count as synced, and never replace a change made here since the pull started.
 */
export async function writeLibrary(db: SQLiteDatabase, library: Library, options: { fromCloud?: boolean } = {}): Promise<void> {
  await inTransaction(db, async (txn) => {
    const titleStmt = await txn.prepareAsync(options.fromCloud ? ADOPT_TITLE : UPSERT_TITLE);
    const watchedStmt = await txn.prepareAsync(options.fromCloud ? ADOPT_WATCHED : UPSERT_WATCHED);
    try {
      for (const t of library.titles) await titleStmt.executeAsync(titleParams(t));
      for (const e of library.episodes) await watchedStmt.executeAsync(watchedParams(e));
    } finally {
      await titleStmt.finalizeAsync();
      await watchedStmt.finalizeAsync();
    }
  });
}

/** Records changed since they last matched the cloud copy. */
export async function unsyncedLibrary(db: SQLiteDatabase): Promise<Library> {
  const titles = await db.getAllAsync<TitleRow>('SELECT * FROM titles WHERE synced = 0');
  const episodes = await db.getAllAsync<WatchedRow>('SELECT * FROM watched WHERE synced = 0');
  return { titles: titles.map(toTitle), episodes: episodes.map(toEpisode) };
}

/** Marks records as matching the cloud copy, unless they changed again in the meantime. */
export async function markSynced(db: SQLiteDatabase, library: Library): Promise<void> {
  if (library.titles.length === 0 && library.episodes.length === 0) return;
  await inTransaction(db, async (txn) => {
    const titleStmt = await txn.prepareAsync('UPDATE titles SET synced = 1 WHERE type = ? AND tmdb_id = ? AND updated_at = ? AND synced = 0');
    const watchedStmt = await txn.prepareAsync(
      'UPDATE watched SET synced = 1 WHERE show_id = ? AND season = ? AND episode = ? AND updated_at = ? AND synced = 0',
    );
    try {
      for (const t of library.titles) await titleStmt.executeAsync([t.type, t.tmdbId, t.updatedAt]);
      for (const e of library.episodes) await watchedStmt.executeAsync([e.showId, e.season, e.episode, e.updatedAt]);
    } finally {
      await titleStmt.finalizeAsync();
      await watchedStmt.finalizeAsync();
    }
  });
}

export async function activeTitles(db: SQLiteDatabase, type?: MediaType): Promise<TrackedTitle[]> {
  const rows = type
    ? await db.getAllAsync<TitleRow>('SELECT * FROM titles WHERE deleted = 0 AND type = ? ORDER BY name', type)
    : await db.getAllAsync<TitleRow>('SELECT * FROM titles WHERE deleted = 0 ORDER BY name');
  return rows.map(toTitle);
}

export async function getTitle(db: SQLiteDatabase, type: MediaType, tmdbId: number): Promise<TrackedTitle | null> {
  const row = await db.getFirstAsync<TitleRow>('SELECT * FROM titles WHERE type = ? AND tmdb_id = ?', type, tmdbId);
  return row ? toTitle(row) : null;
}

export async function saveTitle(db: SQLiteDatabase, t: TrackedTitle): Promise<void> {
  await db.runAsync(UPSERT_TITLE, titleParams(t));
}

export interface TrackInput {
  type: MediaType;
  tmdbId: number;
  name: string;
  posterPath: string | null;
  year: number | null;
  imdbId?: string | null;
  state?: TitleState;
}

/** Adds a title, or brings back one that was removed. */
export async function trackTitle(db: SQLiteDatabase, input: TrackInput): Promise<TrackedTitle> {
  const existing = await getTitle(db, input.type, input.tmdbId);
  const now = nowIso();
  const title: TrackedTitle = {
    type: input.type,
    tmdbId: input.tmdbId,
    imdbId: input.imdbId ?? existing?.imdbId ?? null,
    name: input.name,
    posterPath: input.posterPath,
    year: input.year,
    state: input.state ?? (input.type === 'movie' ? 'planned' : 'watching'),
    remind: existing?.remind ?? true,
    rating: existing?.rating ?? null,
    watchedAt: existing?.watchedAt ?? null,
    addedAt: existing && !existing.deleted ? existing.addedAt : now,
    updatedAt: now,
    deleted: false,
  };
  await saveTitle(db, title);
  return title;
}

export type TitlePatch = Partial<Pick<TrackedTitle, 'state' | 'remind' | 'rating' | 'watchedAt' | 'deleted'>>;

/** A change the person made: stamps `updatedAt`, so it wins the next sync. */
export async function updateTitle(db: SQLiteDatabase, type: MediaType, tmdbId: number, patch: TitlePatch): Promise<void> {
  const existing = await getTitle(db, type, tmdbId);
  if (!existing) return;
  await saveTitle(db, { ...existing, ...patch, updatedAt: nowIso() });
}

/** TMDB metadata refresh: not a change by the person, so `updatedAt` stays. */
export async function refreshTitleMetadata(
  db: SQLiteDatabase,
  type: MediaType,
  tmdbId: number,
  meta: { name: string; posterPath: string | null; year: number | null; imdbId: string | null },
): Promise<void> {
  await db.runAsync(
    'UPDATE titles SET name = ?, poster_path = ?, year = ?, imdb_id = COALESCE(?, imdb_id) WHERE type = ? AND tmdb_id = ?',
    meta.name,
    meta.posterPath,
    meta.year,
    meta.imdbId,
    type,
    tmdbId,
  );
}

export async function watchedSet(db: SQLiteDatabase, showId: number): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ season: number; episode: number }>(
    'SELECT season, episode FROM watched WHERE show_id = ? AND deleted = 0',
    showId,
  );
  return new Set(rows.map((r) => seKey(r.season, r.episode)));
}

/** Watched marks for every show, keyed by show ID. */
export async function allWatched(db: SQLiteDatabase): Promise<Map<number, Set<string>>> {
  const rows = await db.getAllAsync<{ show_id: number; season: number; episode: number }>(
    'SELECT show_id, season, episode FROM watched WHERE deleted = 0',
  );
  const map = new Map<number, Set<string>>();
  for (const r of rows) {
    let set = map.get(r.show_id);
    if (!set) map.set(r.show_id, (set = new Set()));
    set.add(seKey(r.season, r.episode));
  }
  return map;
}

export async function setEpisodesWatched(
  db: SQLiteDatabase,
  showId: number,
  episodes: readonly { season: number; episode: number }[],
  isWatched: boolean,
): Promise<void> {
  const now = nowIso();
  await writeLibrary(db, {
    titles: [],
    episodes: episodes.map((e) => ({
      showId,
      season: e.season,
      episode: e.episode,
      watchedAt: now,
      updatedAt: now,
      deleted: !isWatched,
    })),
  });
}
