import type { SQLiteDatabase } from 'expo-sqlite';

import {
  fromCloudEpisode,
  fromCloudTitle,
  planPull,
  toCloudEpisode,
  toCloudTitle,
  type CloudEpisodeRow,
  type CloudTitleRow,
} from '@/core/cloud';
import { loadLibrary, markSynced, unsyncedLibrary, writeLibrary } from '@/data/library';

import { cloudClient, type Account } from './auth';
import { forgetCalendar } from './calendar';
import { kv } from './kv';

/**
 * Cloud sync for Plus accounts. The library stays on each device; the account keeps a copy in
 * Supabase (public.tracked and public.watched_episodes) that every signed-in device syncs with.
 *
 * Each round pushes the records changed here since they last matched the server (synced = 0),
 * then pulls everything the server stored since the last pull. Both sides keep the newest change,
 * with the merge rules nearby sync and backups use (src/core/merge.ts), so devices agree.
 */

const STATE_KEY = 'cloud-sync';
const PLUS_KEY = 'plus';
const PAGE = 1000;
const PUSH_BATCH = 500;
/** Each pull re-reads this much before the last one, to catch writes that committed late. */
const OVERLAP_MS = 5 * 60 * 1000;

interface Cursors {
  userId: string;
  /** Server time (synced_at) of the newest record pulled from each table. */
  titles: string | null;
  episodes: string | null;
  lastSyncedAt: string | null;
}

export interface SyncStatus {
  syncing: boolean;
  /** Something changed here and a round will start shortly. */
  pending: boolean;
  lastSyncedAt: string | null;
  error: string | null;
}

export interface SyncResult {
  pushed: number;
  received: number;
}

function loadCursors(): Cursors | null {
  try {
    const raw = kv.get(STATE_KEY);
    return raw ? (JSON.parse(raw) as Cursors) : null;
  } catch {
    return null;
  }
}

let status: SyncStatus = { syncing: false, pending: false, lastSyncedAt: loadCursors()?.lastSyncedAt ?? null, error: null };
const listeners = new Set<() => void>();

function setStatus(patch: Partial<SyncStatus>): void {
  status = { ...status, ...patch };
  listeners.forEach((listener) => listener());
}

export function syncStatus(): SyncStatus {
  return status;
}

export function subscribeSyncStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows a round as on its way while the change that starts it waits for more. */
export function markSyncPending(): void {
  if (!status.pending) setStatus({ pending: true });
}

/** Whether this account had Plus the last time the app asked. */
export function cachedPlus(account: Account | null): boolean {
  return !!account && kv.get(PLUS_KEY) === account.userId;
}

/** Asks Supabase. This refreshes the session if it expired, so call it when the person uses sync. */
export async function checkPlus(account: Account): Promise<boolean> {
  const { data, error } = await cloudClient().rpc('is_plus');
  if (error) throw new Error(error.message);
  if (data === true) kv.set(PLUS_KEY, account.userId);
  else kv.remove(PLUS_KEY);
  return data === true;
}

/** After signing out: the device keeps its library, but stops syncing it. */
export function forgetCloudSync(): void {
  kv.remove(STATE_KEY);
  kv.remove(PLUS_KEY);
  forgetCalendar();
  setStatus({ syncing: false, pending: false, lastSyncedAt: null, error: null });
}

class NotPlus extends Error {
  constructor() {
    super('This account doesn’t have Plus.');
  }
}

async function pull<T extends { synced_at: string }>(
  table: 'tracked' | 'watched_episodes',
  columns: string,
  order: string[],
  cursor: string | null,
): Promise<{ rows: T[]; cursor: string | null }> {
  const since = cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z';
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = cloudClient().from(table).select(`${columns},synced_at`).gt('synced_at', since).order('synced_at');
    for (const column of order) query = query.order(column);
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as unknown as T[]));
    if (!data || data.length < PAGE) break;
  }
  let newest = cursor;
  for (const r of rows) {
    if (!newest || Date.parse(r.synced_at) > Date.parse(newest)) newest = new Date(r.synced_at).toISOString();
  }
  return { rows, cursor: newest };
}

const TITLE_COLUMNS = 'type,tmdb_id,imdb_id,name,poster_path,year,state,remind,rating,watched_at,added_at,updated_at,deleted';
const EPISODE_COLUMNS = 'show_id,season,episode,watched_at,updated_at,deleted';

async function syncOnce(db: SQLiteDatabase, account: Account): Promise<SyncResult & { changed: boolean }> {
  if (!(await checkPlus(account))) throw new NotPlus();
  const saved = loadCursors();
  // Another account signed in on this device starts from scratch, merging this library into its own.
  const cursors: Cursors =
    saved?.userId === account.userId ? saved : { userId: account.userId, titles: null, episodes: null, lastSyncedAt: null };

  const local = await unsyncedLibrary(db);
  const titles = local.titles.map(toCloudTitle);
  const episodes = local.episodes.map(toCloudEpisode);
  for (let i = 0; i < Math.max(titles.length, episodes.length); i += PUSH_BATCH) {
    const { error } = await cloudClient().rpc('sync_push', {
      titles: titles.slice(i, i + PUSH_BATCH),
      episodes: episodes.slice(i, i + PUSH_BATCH),
    });
    if (error) throw error.code === '42501' ? new NotPlus() : new Error(error.message);
  }

  // The pull includes what was just pushed, which marks those records as synced.
  const pulledTitles = await pull<CloudTitleRow & { synced_at: string }>('tracked', TITLE_COLUMNS, ['type', 'tmdb_id'], cursors.titles);
  const pulledEpisodes = await pull<CloudEpisodeRow & { synced_at: string }>(
    'watched_episodes',
    EPISODE_COLUMNS,
    ['show_id', 'season', 'episode'],
    cursors.episodes,
  );
  const remote = { titles: pulledTitles.rows.map(fromCloudTitle), episodes: pulledEpisodes.rows.map(fromCloudEpisode) };
  const { adopt, confirm } = planPull(await loadLibrary(db), remote);
  const changed = adopt.titles.length + adopt.episodes.length > 0;
  if (changed) await writeLibrary(db, adopt, { fromCloud: true });
  await markSynced(db, confirm);

  const lastSyncedAt = new Date().toISOString();
  kv.set(STATE_KEY, JSON.stringify({ userId: account.userId, titles: pulledTitles.cursor, episodes: pulledEpisodes.cursor, lastSyncedAt }));
  return { pushed: titles.length + episodes.length, received: adopt.titles.length + adopt.episodes.length, changed };
}

let running: Promise<SyncResult> | null = null;
let again = false;

/**
 * Syncs now. Only one round runs at a time; asking during a round runs one more afterwards.
 * `onChanged` runs when records from other devices were written here.
 */
export function syncNow(db: SQLiteDatabase, account: Account, onChanged: () => void): Promise<SyncResult> {
  if (running) {
    again = true;
    setStatus({ pending: false });
    return running;
  }
  running = (async () => {
    setStatus({ syncing: true, pending: false });
    const total: SyncResult = { pushed: 0, received: 0 };
    try {
      do {
        again = false;
        const result = await syncOnce(db, account);
        total.pushed += result.pushed;
        total.received += result.received;
        if (result.changed) onChanged();
      } while (again);
      setStatus({ syncing: false, error: null, lastSyncedAt: new Date().toISOString() });
      return total;
    } catch (error) {
      if (error instanceof NotPlus) kv.remove(PLUS_KEY);
      setStatus({ syncing: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      running = null;
    }
  })();
  return running;
}

export function isNotPlus(error: unknown): boolean {
  return error instanceof NotPlus;
}
