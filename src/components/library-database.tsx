import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useEffect, type ReactNode } from 'react';

import { DATABASE_NAME, migrateDb } from '@/data/db';
import { isTemporaryLibrary, restoreTemporaryLibrary, saveTemporaryLibrary } from '@/data/temporary-library';
import { useAppState } from '@/state/app-state';

async function openTemporary(db: SQLiteDatabase): Promise<void> {
  await restoreTemporaryLibrary(db);
  await migrateDb(db);
}

/** Opens the library: a file, or a database in memory in a private tab (src/data/temporary-library.web.ts). */
export function LibraryDatabase({ children }: { children: ReactNode }) {
  const temporary = isTemporaryLibrary();
  return (
    <SQLiteProvider databaseName={temporary ? ':memory:' : DATABASE_NAME} onInit={temporary ? openTemporary : migrateDb}>
      {children}
    </SQLiteProvider>
  );
}

/** Copies a private tab's library after every change, so a reload doesn't lose it. */
export function TemporaryLibrarySaver() {
  const db = useSQLiteContext();
  const { libraryVersion } = useAppState();

  useEffect(() => {
    if (!isTemporaryLibrary() || libraryVersion === 0) return;
    const timer = setTimeout(() => {
      saveTemporaryLibrary(db).catch((error: unknown) => console.warn('Could not copy the private library', error));
    }, 200);
    return () => clearTimeout(timer);
  }, [db, libraryVersion]);

  return null;
}
