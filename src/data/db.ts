import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

/**
 * The library lives on the device. Free accounts never send it anywhere;
 * nearby sync and backup files move it between devices. With Plus, cloud sync
 * (src/services/cloud-sync.ts) also keeps a copy in the account.
 */

export const DATABASE_NAME = 'episodic.db';

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs write transactions one at a time. Refreshes run in parallel, and overlapping
 * transactions would otherwise nest on web (one shared connection) or fight over the
 * write lock on iOS. Exclusive on iOS and Android; web only has the shared kind.
 */
export function inTransaction(db: SQLiteDatabase, task: (txn: SQLiteDatabase) => Promise<void>): Promise<void> {
  const run = () =>
    Platform.OS === 'web' ? db.withTransactionAsync(() => task(db)) : db.withExclusiveTransactionAsync((txn) => task(txn));
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

/** Adds a column unless it's there already. SQLite has no ADD COLUMN IF NOT EXISTS. */
async function addColumn(db: SQLiteDatabase, table: string, column: string, type: string): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!columns.some((c) => c.name === column)) await db.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

/** Each entry takes the database from the version of its index to the next one. */
const MIGRATIONS: ((db: SQLiteDatabase) => Promise<void>)[] = [
  async (db) => {
    await db.execAsync(`
CREATE TABLE IF NOT EXISTS titles (
  type TEXT NOT NULL CHECK (type IN ('tv', 'movie')),
  tmdb_id INTEGER NOT NULL,
  imdb_id TEXT,
  name TEXT NOT NULL,
  poster_path TEXT,
  year INTEGER,
  state TEXT NOT NULL,
  remind INTEGER NOT NULL DEFAULT 1,
  rating REAL,
  watched_at TEXT,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (type, tmdb_id)
);

CREATE TABLE IF NOT EXISTS watched (
  show_id INTEGER NOT NULL,
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  watched_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, season, episode)
);

-- Cached TMDB data for tracked titles. Safe to drop at any time; it is refetched.
CREATE TABLE IF NOT EXISTS show_cache (
  tmdb_id INTEGER PRIMARY KEY,
  status TEXT,
  next_air_date TEXT,
  season_count INTEGER,
  backdrop_path TEXT,
  overview TEXT,
  genres TEXT,
  refreshed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS episode_cache (
  show_id INTEGER NOT NULL,
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  name TEXT,
  air_date TEXT,
  episode_type TEXT,
  PRIMARY KEY (show_id, season, episode)
);
CREATE INDEX IF NOT EXISTS episode_cache_air_date ON episode_cache (air_date);

CREATE TABLE IF NOT EXISTS movie_cache (
  tmdb_id INTEGER PRIMARY KEY,
  region TEXT NOT NULL,
  theatrical TEXT,
  digital TEXT,
  physical TEXT,
  runtime INTEGER,
  overview TEXT,
  backdrop_path TEXT,
  refreshed_at TEXT NOT NULL
);
`);
  },

  // Cloud sync pushes the records that changed since they last matched the server.
  async (db) => {
    await addColumn(db, 'titles', 'synced', 'INTEGER NOT NULL DEFAULT 0');
    await addColumn(db, 'watched', 'synced', 'INTEGER NOT NULL DEFAULT 0');
    await db.execAsync(`
CREATE INDEX IF NOT EXISTS titles_unsynced ON titles (synced) WHERE synced = 0;
CREATE INDEX IF NOT EXISTS watched_unsynced ON watched (synced) WHERE synced = 0;
`);
  },

  // Time Machine adds up watch time, so it needs episode runtimes and movie genres. The cache is
  // marked stale so the next refresh fetches them for titles that were cached before.
  async (db) => {
    await addColumn(db, 'episode_cache', 'runtime', 'INTEGER');
    await addColumn(db, 'movie_cache', 'genres', 'TEXT');
    await db.execAsync(`
UPDATE show_cache SET refreshed_at = '';
UPDATE movie_cache SET refreshed_at = '';
`);
  },

  // Exact air times from TVmaze (src/tvmaze/client.ts): the show's TVmaze ID, so it's looked up once,
  // and each episode's air time. The cache is marked stale so the next refresh fetches them.
  async (db) => {
    await addColumn(db, 'show_cache', 'tvmaze_id', 'INTEGER');
    await addColumn(db, 'episode_cache', 'air_stamp', 'TEXT');
    await db.execAsync(`UPDATE show_cache SET refreshed_at = ''`);
  },

  // Whether the next season is confirmed (src/core/renewal.ts), for the Upcoming tab. The cache is
  // marked stale so the next refresh works it out.
  async (db) => {
    await addColumn(db, 'show_cache', 'renewal', 'TEXT');
    await db.execAsync(`UPDATE show_cache SET refreshed_at = ''`);
  },
];

/**
 * Brings the database up to date. Each step and its version number are saved together, so an app
 * that is closed halfway carries on from the last finished step.
 *
 * The steps also skip what is already there. Earlier releases saved the version only after the last
 * step, so an upgrade they didn't finish left tables or columns behind, and every launch after
 * that failed on them. Those libraries open again with this.
 */
export async function migrateDb(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  if (from >= MIGRATIONS.length) return;

  // WAL needs shared memory, which the web build's file system doesn't have. It can't be turned on
  // inside a transaction.
  if (from === 0 && Platform.OS !== 'web') await db.execAsync(`PRAGMA journal_mode = 'wal'`);

  for (let version = from; version < MIGRATIONS.length; version++) {
    await db.withTransactionAsync(async () => {
      await MIGRATIONS[version](db);
      await db.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
}
