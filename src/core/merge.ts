import { episodeKey, titleKey, type Library, type TrackedTitle, type WatchedEpisode } from './types';

/**
 * Merge rules shared by nearby sync, backup import and (later) cloud sync:
 * every record is keyed, and the newest `updatedAt` wins. Removals are tombstones,
 * so an old device can't bring back an episode someone unwatched.
 * Ties break on content, so both devices always reach the same result.
 */

export interface ChangeCounts {
  added: number;
  updated: number;
  removed: number;
}

export interface MergeResult {
  library: Library;
  /** What changed on this side. */
  received: { titles: ChangeCounts; episodes: ChangeCounts };
  /** What the other side will change when it runs the same merge. */
  sent: { titles: ChangeCounts; episodes: ChangeCounts };
  /** Keys both sides had with different values. */
  conflicts: number;
}

type Versioned = { updatedAt: string; deleted: boolean };

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

/** Picks the newer record. Equal timestamps fall back to comparing content, so the choice is symmetric. */
export function pickNewer<T extends Versioned>(a: T, b: T): T {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  return stableStringify(a) >= stableStringify(b) ? a : b;
}

function emptyCounts(): ChangeCounts {
  return { added: 0, updated: 0, removed: 0 };
}

function tally(counts: ChangeCounts, before: Versioned | undefined, after: Versioned): void {
  if (!before) {
    if (!after.deleted) counts.added += 1;
  } else if (after.deleted && !before.deleted) {
    counts.removed += 1;
  } else if (!after.deleted && before.deleted) {
    counts.added += 1;
  } else if (!after.deleted) {
    counts.updated += 1;
  }
}

function mergeRecords<T extends Versioned>(
  local: readonly T[],
  remote: readonly T[],
  key: (t: T) => string,
): { merged: T[]; received: ChangeCounts; sent: ChangeCounts; conflicts: number } {
  const localMap = new Map(local.map((t) => [key(t), t]));
  const remoteMap = new Map(remote.map((t) => [key(t), t]));
  const received = emptyCounts();
  const sent = emptyCounts();
  let conflicts = 0;
  const merged: T[] = [];

  for (const k of new Set([...localMap.keys(), ...remoteMap.keys()])) {
    const l = localMap.get(k);
    const r = remoteMap.get(k);
    const winner = l && r ? pickNewer(l, r) : (l ?? r)!;
    merged.push(winner);

    const lStr = l ? stableStringify(l) : null;
    const rStr = r ? stableStringify(r) : null;
    const wStr = stableStringify(winner);
    if (l && r && lStr !== rStr) conflicts += 1;
    if (lStr !== wStr) tally(received, l, winner);
    if (rStr !== wStr) tally(sent, r, winner);
  }

  return { merged, received, sent, conflicts };
}

export function mergeLibraries(local: Library, remote: Library): MergeResult {
  const t = mergeRecords<TrackedTitle>(local.titles, remote.titles, titleKey);
  const e = mergeRecords<WatchedEpisode>(local.episodes, remote.episodes, episodeKey);
  return {
    library: { titles: t.merged, episodes: e.merged },
    received: { titles: t.received, episodes: e.received },
    sent: { titles: t.sent, episodes: e.sent },
    conflicts: t.conflicts + e.conflicts,
  };
}

/**
 * Makes `incoming` the whole library: anything only on this device becomes a tombstone,
 * and incoming records are stamped `now` so they win the next sync.
 */
export function replaceLibrary(local: Library, incoming: Library, now: string): Library {
  const incomingTitles = new Set(incoming.titles.map(titleKey));
  const incomingEpisodes = new Set(incoming.episodes.map(episodeKey));
  return {
    titles: [
      ...incoming.titles.map((t) => ({ ...t, updatedAt: now })),
      ...local.titles
        .filter((t) => !incomingTitles.has(titleKey(t)))
        .map((t) => ({ ...t, deleted: true, updatedAt: now })),
    ],
    episodes: [
      ...incoming.episodes.map((e) => ({ ...e, updatedAt: now })),
      ...local.episodes
        .filter((e) => !incomingEpisodes.has(episodeKey(e)))
        .map((e) => ({ ...e, deleted: true, updatedAt: now })),
    ],
  };
}
