import { backupDatabaseAsync, deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { inTransaction } from '@/data/db';

/**
 * Safari's Private Browsing has no private file system (OPFS), where the library normally lives.
 * There the library is an in-memory database instead, with a copy in IndexedDB so that it survives
 * a reload or the trip to Google and back. The browser deletes the copy with the private tab.
 */
const STORE = 'library';
const KEY = 'copy';

let temporary = false;

export const isTemporaryLibrary = (): boolean => temporary;

/** Call before the database opens. */
export function startTemporaryLibrary(): void {
  temporary = true;
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('episodic-temporary', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const connection = open.result;
      const transaction = connection.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        connection.close();
        resolve(request.result);
      };
      transaction.onabort = () => {
        connection.close();
        reject(transaction.error);
      };
    };
  });
}

/** Puts the copy back into the new, empty in-memory database. */
export async function restoreTemporaryLibrary(db: SQLiteDatabase): Promise<void> {
  if (!temporary) return;
  let copy: Uint8Array | undefined;
  try {
    copy = await withStore<Uint8Array | undefined>('readonly', (store) => store.get(KEY));
  } catch {
    return; // No IndexedDB either: the library lasts until the page reloads.
  }
  if (!copy) return;
  const source = await deserializeDatabaseAsync(copy, { useNewConnection: true });
  try {
    await backupDatabaseAsync({ sourceDatabase: source, destDatabase: db });
  } finally {
    await source.closeAsync();
  }
}

let waiting: Promise<void> | null = null;

/**
 * Starts right away, so the copy is made before the refresh that follows a change takes the write
 * queue. A save that hasn't started yet also covers the changes made while it waits.
 */
export function saveTemporaryLibrary(db: SQLiteDatabase): Promise<void> {
  if (!temporary) return Promise.resolve();
  waiting ??= save(db).catch((error: unknown) => {
    waiting = null;
    throw error;
  });
  return waiting;
}

async function save(db: SQLiteDatabase): Promise<void> {
  let bytes: Uint8Array | undefined;
  // In the write queue, so the copy never holds half a change.
  await inTransaction(db, async (txn) => {
    waiting = null;
    bytes = await txn.serializeAsync();
  });
  if (bytes) await withStore('readwrite', (store) => store.put(bytes, KEY));
}
