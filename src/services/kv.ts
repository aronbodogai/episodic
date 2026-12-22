import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { sessionStorage } from './session-storage';

/**
 * Small synchronous key-value storage for settings, the account and report lists.
 * Native uses expo-sqlite's store; web uses localStorage (kv.web.ts), because the
 * synchronous SQLite API on web needs a cross-origin-isolated page.
 */
export const kv = {
  get: (key: string): string | null => Storage.getItemSync(key),
  set: (key: string, value: string): void => Storage.setItemSync(key, value),
  remove: (key: string): void => {
    Storage.removeItemSync(key);
  },
};

/** The sign-in session, in the system keychain (iOS) or encrypted with the Keystore (Android). */
export const authStorage = sessionStorage(
  { getItem: SecureStore.getItemAsync, setItem: SecureStore.setItemAsync, removeItem: SecureStore.deleteItemAsync },
  Storage,
  () => Date.now().toString(36),
);
