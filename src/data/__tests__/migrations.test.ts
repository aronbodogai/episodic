import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { migrateDb } from '../db';

// The app's TypeScript setup leaves out Node's types, so Node code can't slip into the app.
interface DatabaseSync {
  exec(sql: string): void;
  prepare(sql: string): { all(): unknown[]; get(): unknown };
  isTransaction: boolean;
}
const { DatabaseSync } = jest.requireActual<{ DatabaseSync: new (path: string) => DatabaseSync }>('node:sqlite');

/** The parts of expo-sqlite that migrateDb uses, on Node's SQLite. `stopAt` throws before that statement. */
function open(raw: DatabaseSync, stopAt = Infinity) {
  let statements = 0;
  const step = () => {
    if (statements++ >= stopAt) throw new Error('app closed');
  };
  const db = {
    execAsync: async (sql: string) => {
      step();
      raw.exec(sql);
    },
    getAllAsync: async (sql: string) => {
      step();
      return raw.prepare(sql).all();
    },
    getFirstAsync: async (sql: string) => raw.prepare(sql).get() ?? null,
    withTransactionAsync: async (task: () => Promise<void>) => {
      raw.exec('BEGIN');
      try {
        await task();
        step();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  } as unknown as SQLiteDatabase;
  return { db, statements: () => statements };
}

const version = (raw: DatabaseSync) => (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

function schema(raw: DatabaseSync): string[] {
  const tables = raw.prepare("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all() as {
    name: string;
    type: string;
  }[];
  return tables.map((t) => {
    const columns = t.type === 'table' ? (raw.prepare(`PRAGMA table_info(${t.name})`).all() as { name: string }[]).map((c) => c.name) : [];
    return `${t.name}(${columns.sort().join()})`;
  });
}

const addShow = (raw: DatabaseSync) =>
  raw.exec("INSERT INTO titles (type, tmdb_id, name, state, added_at, updated_at) VALUES ('tv', 1396, 'Breaking Bad', 'watching', 'x', 'x')");

/** A library as release `v` left it: stops after `v` finished steps. */
async function atVersion(v: number): Promise<DatabaseSync> {
  for (let stop = 1; ; stop++) {
    const raw = new DatabaseSync(':memory:');
    await migrateDb(open(raw, stop).db).catch(() => {});
    if (version(raw) === v) return raw;
    if (stop > 200) throw new Error(`never at version ${v}`);
  }
}

let latest: string[];
let latestVersion: number;
beforeAll(async () => {
  const raw = new DatabaseSync(':memory:');
  await migrateDb(open(raw).db);
  latest = schema(raw);
  latestVersion = version(raw);
});

test('every earlier version upgrades and keeps the library', async () => {
  expect(latestVersion).toBeGreaterThanOrEqual(5);
  for (let v = 1; v < latestVersion; v++) {
    const raw = await atVersion(v);
    addShow(raw);
    await migrateDb(open(raw).db);
    expect(version(raw)).toBe(latestVersion);
    expect(schema(raw)).toEqual(latest);
    expect(raw.prepare('SELECT name FROM titles').all()).toEqual([expect.objectContaining({ name: 'Breaking Bad' })]);
  }
});

test('an upgrade stopped at any statement finishes at the next launch', async () => {
  const full = open(new DatabaseSync(':memory:'));
  await migrateDb(full.db);
  expect(full.statements()).toBeGreaterThan(10);
  for (let stop = 0; stop < full.statements(); stop++) {
    const raw = new DatabaseSync(':memory:');
    await expect(migrateDb(open(raw, stop).db)).rejects.toThrow('app closed');
    await migrateDb(open(raw).db);
    expect(version(raw)).toBe(latestVersion);
    expect(schema(raw)).toEqual(latest);
  }
});

test('libraries that an earlier release left half upgraded open again', async () => {
  // Those releases ran the same steps but saved the version only after the last one.
  for (let v = 1; v < latestVersion; v++) {
    for (const saved of [0, v - 1]) {
      const raw = await atVersion(v);
      addShow(raw);
      raw.exec(`PRAGMA user_version = ${saved}`);
      await migrateDb(open(raw).db);
      expect(schema(raw)).toEqual(latest);
      expect(raw.prepare('SELECT count(*) AS n FROM titles').get()).toEqual(expect.objectContaining({ n: 1 }));
    }
  }
});

test('a database from a newer release is left alone', async () => {
  const raw = new DatabaseSync(':memory:');
  await migrateDb(open(raw).db);
  raw.exec('PRAGMA user_version = 99');
  await migrateDb(open(raw).db);
  expect(version(raw)).toBe(99);
});

test('phones turn on WAL outside a transaction', async () => {
  expect(Platform.OS).not.toBe('web');
  const raw = new DatabaseSync(':memory:');
  const { db } = open(raw);
  const inTransaction: boolean[] = [];
  const exec = db.execAsync;
  db.execAsync = async (sql: string) => {
    if (/journal_mode/.test(sql)) inTransaction.push(raw.isTransaction);
    await exec(sql);
  };
  await migrateDb(db);
  expect(inTransaction).toEqual([false]);
});
