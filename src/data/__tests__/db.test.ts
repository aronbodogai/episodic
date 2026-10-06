import type { SQLiteDatabase } from 'expo-sqlite';

import { inTransaction } from '../db';

/** A stand-in that records when each transaction starts and ends. */
function fakeDb(log: string[]) {
  const run = async (task: () => Promise<void>) => {
    log.push('begin');
    await task();
    log.push('commit');
  };
  return {
    withExclusiveTransactionAsync: (task: (txn: unknown) => Promise<void>) => run(() => task(null)),
    withTransactionAsync: (task: () => Promise<void>) => run(task),
  } as unknown as SQLiteDatabase;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('inTransaction', () => {
  it('runs overlapping transactions one after another', async () => {
    const log: string[] = [];
    const db = fakeDb(log);
    await Promise.all([
      inTransaction(db, async () => {
        log.push('a');
        await tick();
      }),
      inTransaction(db, async () => {
        log.push('b');
      }),
    ]);
    expect(log).toEqual(['begin', 'a', 'commit', 'begin', 'b', 'commit']);
  });

  it('keeps going after a failed transaction', async () => {
    const log: string[] = [];
    const db = fakeDb(log);
    const failed = inTransaction(db, async () => {
      throw new Error('boom');
    });
    const next = inTransaction(db, async () => {
      log.push('next');
    });
    await expect(failed).rejects.toThrow('boom');
    await next;
    expect(log).toContain('next');
  });
});
