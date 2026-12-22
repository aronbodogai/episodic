import { fetchWithTimeout } from './http';
import { kv } from './kv';

/**
 * Runtime configuration. The TMDB token ships in the build from `.env.local`,
 * but the Worker at EXPO_PUBLIC_API_URL can hand out a replacement, so a leaked
 * or revoked token can be rotated without an App Store release.
 */

const DEFAULT_TMDB_BASE = 'https://api.themoviedb.org/3';
const REMOTE_KEY = 'remote-config';

/** Base URL of the Cloudflare Worker (feedback, remote config, Sign in with Apple revocation). Empty turns them off. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

/**
 * Shows Plus: the Plans screen, cloud sync, server alerts and the calendar feed. Off until Plus can be
 * bought, because charging for it makes the app commercial under TMDB's terms. EXPO_PUBLIC_PLUS=1 turns it on.
 */
export const PLUS_ENABLED = process.env.EXPO_PUBLIC_PLUS === '1';

/** Shows Plex: the Settings row, the Plex screen and Play on Plex. Off until signing in to Plex works. EXPO_PUBLIC_PLEX=1 turns it on. */
export const PLEX_ENABLED = process.env.EXPO_PUBLIC_PLEX === '1';

interface RemoteConfig {
  tmdbBaseUrl?: string;
  tmdbToken?: string;
}

let remote: RemoteConfig = readCachedRemote();

function readCachedRemote(): RemoteConfig {
  try {
    const raw = kv.get(REMOTE_KEY);
    return raw ? (JSON.parse(raw) as RemoteConfig) : {};
  } catch {
    return {};
  }
}

export function getTmdbConfig(): { baseUrl: string; token: string } {
  return {
    baseUrl: remote.tmdbBaseUrl || process.env.EXPO_PUBLIC_TMDB_BASE_URL || DEFAULT_TMDB_BASE,
    token: remote.tmdbToken || process.env.EXPO_PUBLIC_TMDB_READ_TOKEN || '',
  };
}

/**
 * Called when TMDB rejects `token`. A bad remote token is dropped so the built-in one takes over,
 * which keeps one wrong Worker secret from breaking every installed app.
 * Returns a token to retry with, or null.
 */
export function tmdbTokenRejected(token: string): string | null {
  if (!remote.tmdbToken || remote.tmdbToken !== token) return null;
  remote = { ...remote, tmdbToken: undefined };
  kv.set(REMOTE_KEY, JSON.stringify(remote));
  const builtIn = process.env.EXPO_PUBLIC_TMDB_READ_TOKEN || '';
  return builtIn && builtIn !== token ? builtIn : null;
}

/** Fetches remote config in the background. Failures keep the cached or built-in values. */
export async function loadRemoteConfig(): Promise<void> {
  if (!API_URL) return;
  try {
    const res = await fetchWithTimeout(`${API_URL}/config`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const data = (await res.json()) as RemoteConfig;
    remote = {
      tmdbBaseUrl: typeof data.tmdbBaseUrl === 'string' ? data.tmdbBaseUrl : undefined,
      tmdbToken: typeof data.tmdbToken === 'string' ? data.tmdbToken : undefined,
    };
    kv.set(REMOTE_KEY, JSON.stringify(remote));
  } catch {
    // Offline or Worker not deployed yet: keep what we have.
  }
}
