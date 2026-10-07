import * as Crypto from 'expo-crypto';
import { PermissionsAndroid, Platform } from 'react-native';

import { commitmentText } from '@/core/nearby-protocol';
import { kv } from './kv';

type NearbyModule = typeof import('expo-nearby-connections');

/**
 * Nearby sync rides on Apple's Multipeer Connectivity on iPhone and iPad, and Google's Nearby
 * Connections on Android (Bluetooth or peer-to-peer Wi-Fi), through expo-nearby-connections.
 * The two don't talk to each other, so an iPhone can't sync with an Android phone this way.
 * That module is native code, so it is missing in Expo Go and on the web; loading it lazily
 * keeps the rest of the app usable there.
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

/**
 * Android asks at runtime for what Nearby Connections needs: Bluetooth from Android 12, nearby
 * Wi-Fi devices from Android 13, and location before that. iOS asks by itself when sync starts.
 */
export async function nearbyPermissionsGranted(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const { PERMISSIONS, RESULTS } = PermissionsAndroid;
  const level = Number(Platform.Version);
  const needed = [
    ...(level >= 31 ? [PERMISSIONS.BLUETOOTH_SCAN, PERMISSIONS.BLUETOOTH_ADVERTISE, PERMISSIONS.BLUETOOTH_CONNECT] : []),
    ...(level >= 33 ? [PERMISSIONS.NEARBY_WIFI_DEVICES] : [PERMISSIONS.ACCESS_FINE_LOCATION]),
  ];
  const result = await PermissionsAndroid.requestMultiple(needed);
  return needed.every((permission) => result[permission] === RESULTS.GRANTED);
}

/** The commitment a `hello` carries for this side's nonce. */
export function commitTo(nonce: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, commitmentText(nonce));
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
