import type { SQLiteDatabase } from 'expo-sqlite';

/** Only browsers have private tabs. See temporary-library.web.ts. */
export const isTemporaryLibrary = (): boolean => false;
export const restoreTemporaryLibrary = async (_db: SQLiteDatabase): Promise<void> => {};
export const saveTemporaryLibrary = async (_db: SQLiteDatabase): Promise<void> => {};
