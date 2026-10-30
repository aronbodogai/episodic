import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

/**
 * The library lives on the device. Free accounts never send it anywhere;
 * nearby sync and backup files move it between devices. With Plus, cloud sync
 * (src/services/cloud-sync.ts) also keeps a copy in the account.
 */

export const DATABASE_NAME = 'episodic.db';
const DATABASE_VERSION = 5;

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

export async function migrateDb(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  if (version >= DATABASE_VERSION) return;

  if (version === 0) {
    // WAL needs shared memory, which the web build's file system doesn't have.
    if (Platform.OS !== 'web') await db.execAsync(`PRAGMA journal_mode = 'wal';`);
    await db.execAsync(`
CREATE TABLE titles (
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

CREATE TABLE watched (
  show_id INTEGER NOT NULL,
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  watched_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, season, episode)
);

-- Cached TMDB data for tracked titles. Safe to drop at any time; it is refetched.
CREATE TABLE show_cache (
  tmdb_id INTEGER PRIMARY KEY,
  status TEXT,
  next_air_date TEXT,
  season_count INTEGER,
  backdrop_path TEXT,
  overview TEXT,
  genres TEXT,
  refreshed_at TEXT NOT NULL
);

CREATE TABLE episode_cache (
  show_id INTEGER NOT NULL,
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  name TEXT,
  air_date TEXT,
  episode_type TEXT,
  PRIMARY KEY (show_id, season, episode)
);
CREATE INDEX episode_cache_air_date ON episode_cache (air_date);

CREATE TABLE movie_cache (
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
    version = 1;
  }

  if (version === 1) {
    // Cloud sync pushes the records that changed since they last matched the server.
    await db.execAsync(`
ALTER TABLE titles ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE watched ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
CREATE INDEX titles_unsynced ON titles (synced) WHERE synced = 0;
CREATE INDEX watched_unsynced ON watched (synced) WHERE synced = 0;
`);
    version = 2;
  }

  if (version === 2) {
    // Time Machine adds up watch time, so it needs episode runtimes and movie genres. The cache is
    // marked stale so the next refresh fetches them for titles that were cached before.
    await db.execAsync(`
ALTER TABLE episode_cache ADD COLUMN runtime INTEGER;
ALTER TABLE movie_cache ADD COLUMN genres TEXT;
UPDATE show_cache SET refreshed_at = '';
UPDATE movie_cache SET refreshed_at = '';
`);
    version = 3;
  }

  if (version === 3) {
    // Exact air times from TVmaze (src/tvmaze/client.ts): the show's TVmaze ID, so it's looked up once,
    // and each episode's air time. The cache is marked stale so the next refresh fetches them.
    await db.execAsync(`
ALTER TABLE show_cache ADD COLUMN tvmaze_id INTEGER;
ALTER TABLE episode_cache ADD COLUMN air_stamp TEXT;
UPDATE show_cache SET refreshed_at = '';
`);
    version = 4;
  }

  if (version === 4) {
    // Whether the next season is confirmed (src/core/renewal.ts), for the Upcoming tab. The cache is
    // marked stale so the next refresh works it out.
    await db.execAsync(`
ALTER TABLE show_cache ADD COLUMN renewal TEXT;
UPDATE show_cache SET refreshed_at = '';
`);
    version = 5;
  }

  await db.execAsync(`PRAGMA user_version = ${DATABASE_VERSION}`);
}
