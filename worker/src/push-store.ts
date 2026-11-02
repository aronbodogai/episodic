import type { ShowState, ShowStates } from './alerts.ts';
import type { DueReminder, PushStore } from './push.ts';

/** The push server's storage in D1. Tables are in push-migrations/. */
export function d1Store(db: D1Database): PushStore {
  return {
    async replace(subscription, endpoint, reminders, now) {
      // Only the browser's own reminders: queued alerts stay.
      const statements = [db.prepare("DELETE FROM reminders WHERE subscription = ? AND kind = 'reminder'").bind(subscription)];
      if (reminders.length > 0) {
        statements.push(
          db
            .prepare(
              'INSERT INTO subscriptions (id, endpoint, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET endpoint = excluded.endpoint, updated_at = excluded.updated_at',
            )
            .bind(subscription, endpoint, now),
          ...reminders.map((r) =>
            db.prepare("INSERT OR REPLACE INTO reminders (subscription, at, payload, kind) VALUES (?, ?, ?, 'reminder')").bind(subscription, r.at, r.payload),
          ),
        );
      }
      await db.batch(statements);
    },
    async enqueue(subscription, endpoint, alerts, now) {
      await db.batch([
        db
          .prepare(
            'INSERT INTO subscriptions (id, endpoint, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET endpoint = excluded.endpoint, updated_at = excluded.updated_at',
          )
          .bind(subscription, endpoint, now),
        ...alerts.map((a) =>
          db.prepare("INSERT OR REPLACE INTO reminders (subscription, at, payload, kind) VALUES (?, ?, ?, 'alert')").bind(subscription, a.at, a.payload),
        ),
      ]);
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
    async oldest() {
      const row = await db.prepare('SELECT MIN(at) AS at FROM reminders').first<{ at: number | null }>();
      return row?.at ?? null;
    },
  };
}

export function d1ShowStates(db: D1Database): ShowStates {
  return {
    async load(ids) {
      const states = new Map<number, ShowState>();
      // D1 limits bound parameters per statement, so look shows up in slices.
      for (let i = 0; i < ids.length; i += 90) {
        const slice = ids.slice(i, i + 90);
        const { results } = await db
          .prepare(`SELECT tmdb_id, status, seasons, checked_at FROM show_state WHERE tmdb_id IN (${slice.map(() => '?').join(',')})`)
          .bind(...slice)
          .all<{ tmdb_id: number; status: string | null; seasons: number; checked_at: number }>();
        for (const r of results) states.set(r.tmdb_id, { status: r.status, seasons: r.seasons, checkedAt: r.checked_at });
      }
      return states;
    },
    async save(id, state) {
      await db
        .prepare(
          'INSERT INTO show_state (tmdb_id, status, seasons, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT (tmdb_id) DO UPDATE SET status = excluded.status, seasons = excluded.seasons, checked_at = excluded.checked_at',
        )
        .bind(id, state.status, state.seasons, state.checkedAt)
        .run();
    },
  };
}
