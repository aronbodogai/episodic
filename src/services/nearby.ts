import { Platform } from 'react-native';

import { kv } from './kv';

type NearbyModule = typeof import('expo-nearby-connections');

/**
 * Nearby sync rides on Apple's Multipeer Connectivity (Bluetooth or peer-to-peer Wi-Fi)
 * through expo-nearby-connections. That module is native code, so it is missing in Expo Go
 * and on the web; loading it lazily keeps the rest of the app usable there.
 */
let cached: NearbyModule | null | undefined;

export function loadNearbyModule(): NearbyModule | null {
  if (cached !== undefined) return cached;
  if (Platform.OS === 'web') return (cached = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('expo-nearby-connections') as NearbyModule;
  } catch {
    cached = null;
  }
  return cached;
}

const LAST_SYNC_KEY = 'nearby-last-sync';

export interface PeerSync {
  name: string;
  at: string;
}

export function loadPeerSyncs(): PeerSync[] {
  try {
    const raw = kv.get(LAST_SYNC_KEY);
    return raw ? (JSON.parse(raw) as PeerSync[]) : [];
  } catch {
    return [];
  }
}

export function recordPeerSync(name: string): void {
  const rest = loadPeerSyncs().filter((p) => p.name !== name);
  kv.set(LAST_SYNC_KEY, JSON.stringify([{ name, at: new Date().toISOString() }, ...rest].slice(0, 10)));
}
