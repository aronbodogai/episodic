import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';

import {
  itemKey,
  parseEntries,
  parseSections,
  parseServers,
  type PlexAvailability,
  type PlexItem,
  type PlexKind,
  type PlexServer,
} from '@/core/plex';

import { appVersion } from './diagnostics';
import { kv } from './kv';

/**
 * Plex: sign in with plex.tv, find the servers on the account, and index which movies and shows
 * each one holds (by TMDB id) so a title can offer "Play on Plex" without a request per screen.
 * The token and the index stay on the device.
 */

const ACCOUNT_KEY = 'plex-account';
const INDEX_KEY = 'plex-index';
const CLIENT_KEY = 'plex-client-id';
/** The index is rebuilt when it is older than this. */
const INDEX_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const PAGE = 1000;

interface Account {
  /** The plex.tv token. */
  token: string;
  username: string | null;
  servers: PlexServer[];
}

interface Index {
  at: number;
  /** Per server: the machine id, whether it answered last time, and its items as [kind:tmdbId, ratingKey]. */
  servers: { machineId: string; name: string; reachable: boolean; items: [string, string][] }[];
}

function clientId(): string {
  let id = kv.get(CLIENT_KEY);
  if (!id) {
    id = Crypto.randomUUID();
    kv.set(CLIENT_KEY, id);
  }
  return id;
}

function headers(token?: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'X-Plex-Client-Identifier': clientId(),
    'X-Plex-Product': 'Episodic',
    'X-Plex-Version': appVersion(),
    'X-Plex-Platform': Platform.OS === 'web' ? 'Web' : Platform.OS === 'ios' ? 'iOS' : 'Android',
    ...(token ? { 'X-Plex-Token': token } : {}),
  };
}

async function getJson(url: string, token?: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: headers(token), signal: controller.signal });
    if (!res.ok) throw new Error(`Plex answered ${res.status}.`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---- Account ----

function readAccount(): Account | null {
  try {
    const raw = kv.get(ACCOUNT_KEY);
    return raw ? (JSON.parse(raw) as Account) : null;
  } catch {
    return null;
  }
}

export function plexAccount(): { username: string | null; servers: string[] } | null {
  const account = readAccount();
  return account ? { username: account.username, servers: account.servers.map((s) => s.name) } : null;
}

export const plexConnected = () => readAccount() !== null;

export function disconnectPlex(): void {
  kv.remove(ACCOUNT_KEY);
  kv.remove(INDEX_KEY);
  listeners.forEach((l) => l());
}

export interface PlexLogin {
  /** Where the person approves this app. */
  url: string;
  /** Resolves once they have, or rejects when the code expires or `signal` aborts. */
  done: Promise<void>;
}

/**
 * Starts plex.tv's PIN sign in. The caller sends the person to `url`; `done` finishes the connection.
 * On the web the popup is opened here, synchronously, so browsers don't block it.
 */
export async function beginPlexLogin(signal: AbortSignal): Promise<PlexLogin> {
  const popup = Platform.OS === 'web' ? window.open('about:blank', '_blank') : null;
  if (Platform.OS === 'web' && !popup) throw new Error("The Plex sign in window was blocked. Allow pop-ups for this site and try again.");
  let pin: { id: number; code: string };
  try {
    const res = await fetch('https://plex.tv/api/v2/pins?strong=true', { method: 'POST', headers: headers() });
    if (!res.ok) throw new Error(`Plex answered ${res.status}.`);
    pin = (await res.json()) as { id: number; code: string };
  } catch (e) {
    popup?.close();
    throw new Error(e instanceof Error && e.message.startsWith('Plex') ? e.message : "Couldn't reach plex.tv.");
  }
  const url = `https://app.plex.tv/auth/#!?clientID=${encodeURIComponent(clientId())}&code=${pin.code}&context%5Bdevice%5D%5Bproduct%5D=Episodic`;
  if (popup) popup.location.href = url;

  const done = (async () => {
    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline) {
      if (signal.aborted) throw new Error('Cancelled.');
      await new Promise((r) => setTimeout(r, 1500));
      let check: { authToken?: string | null };
      try {
        check = (await getJson(`https://plex.tv/api/v2/pins/${pin.id}?code=${pin.code}`)) as { authToken?: string | null };
      } catch {
        // A dropped request (the phone switching to the Plex window, say) shouldn't end the sign in.
        continue;
      }
      if (check.authToken) {
        popup?.close();
        await finishLogin(check.authToken);
        return;
      }
    }
    throw new Error('Plex sign in timed out. Try again.');
  })();
  return { url, done };
}

async function finishLogin(token: string): Promise<void> {
  const resources = await getJson('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', token);
  const servers = parseServers(resources);
  let username: string | null = null;
  try {
    username = ((await getJson('https://plex.tv/api/v2/user', token)) as { username?: string; title?: string }).username ?? null;
  } catch {
    // The name is only for display.
  }
  kv.set(ACCOUNT_KEY, JSON.stringify({ token, username, servers } satisfies Account));
  kv.remove(INDEX_KEY);
  listeners.forEach((l) => l());
  refreshPlexIndex().catch(() => {});
}

// ---- Index ----

const listeners = new Set<() => void>();

/** Calls back when the account or the index changes. Returns the unsubscribe. */
export function onPlexChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readIndex(): Index | null {
  try {
    const raw = kv.get(INDEX_KEY);
    return raw ? (JSON.parse(raw) as Index) : null;
  } catch {
    return null;
  }
}

async function indexServer(server: PlexServer): Promise<[string, string][] | null> {
  for (const base of server.connections) {
    try {
      const sections = parseSections(await getJson(`${base}/library/sections`, server.token, 6000));
      const items: [string, string][] = [];
      for (const section of sections) {
        for (let start = 0; ; start += PAGE) {
          const url = `${base}/library/sections/${section.key}/all?includeGuids=1&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${PAGE}`;
          const { entries, total } = parseEntries(await getJson(url, server.token, 20000), section.kind);
          for (const e of entries) items.push([itemKey(e.kind, e.tmdbId), e.ratingKey]);
          if (start + PAGE >= total) break;
        }
      }
      return items;
    } catch {
      // Try the next address.
    }
  }
  return null;
}

let inFlight: Promise<void> | null = null;

/** Rebuilds the index from the servers. A server that doesn't answer keeps what was known of it. */
export function refreshPlexIndex(): Promise<void> {
  inFlight ??= (async () => {
    const account = readAccount();
    if (!account) return;
    const previous = readIndex();
    const servers: Index['servers'] = [];
    await Promise.all(
      account.servers.map(async (server) => {
        const items = await indexServer(server);
        const old = previous?.servers.find((s) => s.machineId === server.machineId);
        servers.push({ machineId: server.machineId, name: server.name, reachable: items !== null, items: items ?? old?.items ?? [] });
      }),
    );
    kv.set(INDEX_KEY, JSON.stringify({ at: Date.now(), servers } satisfies Index));
    listeners.forEach((l) => l());
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function plexIndexSummary(): { servers: { name: string; reachable: boolean; titles: number }[]; at: number } | null {
  const index = readIndex();
  return index ? { at: index.at, servers: index.servers.map((s) => ({ name: s.name, reachable: s.reachable, titles: s.items.length })) } : null;
}

/** Whether a movie or show is on one of the connected servers. Refreshes a stale index in the background. */
export function lookupPlex(kind: PlexKind, tmdbId: number): PlexAvailability {
  if (!readAccount()) return { status: 'disconnected' };
  const index = readIndex();
  if (!index || Date.now() - index.at > INDEX_MAX_AGE_MS) refreshPlexIndex().catch(() => {});
  const key = itemKey(kind, tmdbId);
  for (const server of index?.servers ?? []) {
    const hit = server.items.find(([k]) => k === key);
    if (hit) return { status: 'available', item: { machineId: server.machineId, ratingKey: hit[1] } satisfies PlexItem };
  }
  return { status: 'unavailable' };
}
