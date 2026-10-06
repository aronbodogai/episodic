import Storage from 'expo-sqlite/kv-store';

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

/** Async storage in the shape Supabase Auth expects, for the session. */
export const authStorage = Storage;
