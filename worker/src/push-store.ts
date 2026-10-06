import type { DueReminder, PushStore } from './push.ts';

/** The push server's storage in D1. Tables are in push-migrations/. */
export function d1Store(db: D1Database): PushStore {
  return {
    async replace(subscription, endpoint, reminders, now) {
      const statements = [db.prepare('DELETE FROM reminders WHERE subscription = ?').bind(subscription)];
      if (reminders.length === 0) {
        statements.push(db.prepare('DELETE FROM subscriptions WHERE id = ?').bind(subscription));
      } else {
        statements.push(
          db
            .prepare(
              'INSERT INTO subscriptions (id, endpoint, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET endpoint = excluded.endpoint, updated_at = excluded.updated_at',
            )
            .bind(subscription, endpoint, now),
          ...reminders.map((r) => db.prepare('INSERT INTO reminders (subscription, at, payload) VALUES (?, ?, ?)').bind(subscription, r.at, r.payload)),
        );
      }
      await db.batch(statements);
    },
    async forget(subscription) {
      await db.batch([
        db.prepare('DELETE FROM reminders WHERE subscription = ?').bind(subscription),
        db.prepare('DELETE FROM subscriptions WHERE id = ?').bind(subscription),
      ]);
    },
    async due(now, limit) {
      const { results } = await db
        .prepare(
          'SELECT r.subscription AS subscription, s.endpoint AS endpoint, r.at AS at, r.payload AS payload FROM reminders r JOIN subscriptions s ON s.id = r.subscription WHERE r.at <= ? ORDER BY r.at LIMIT ?',
        )
        .bind(now, limit)
        .all<DueReminder>();
      return results;
    },
    async delivered(subscription, at) {
      await db.prepare('DELETE FROM reminders WHERE subscription = ? AND at = ?').bind(subscription, at).run();
    },
    async prune(before) {
      await db.batch([
        db.prepare('DELETE FROM reminders WHERE at < ?').bind(before),
        db.prepare('DELETE FROM subscriptions WHERE id NOT IN (SELECT DISTINCT subscription FROM reminders)'),
      ]);
    },
  };
}
