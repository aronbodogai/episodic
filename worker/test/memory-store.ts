import type { DueReminder, Reminder } from '../src/push.ts';

type Queued = Reminder & { kind: 'reminder' | 'alert' };

/** An in-memory store with the same behaviour as the D1 one. */
export function memoryStore() {
  const subscriptions = new Map<string, string>();
  const reminders = new Map<string, Queued[]>();
  return {
    subscriptions,
    reminders,
    async replace(subscription: string, endpoint: string, list: Reminder[]) {
      const alerts = (reminders.get(subscription) ?? []).filter((r) => r.kind === 'alert');
      if (list.length > 0) subscriptions.set(subscription, endpoint);
      reminders.set(subscription, [...alerts, ...list.map((r) => ({ ...r, kind: 'reminder' as const }))]);
    },
    async enqueue(subscription: string, endpoint: string, list: Reminder[]) {
      subscriptions.set(subscription, endpoint);
      reminders.set(subscription, [...(reminders.get(subscription) ?? []), ...list.map((r) => ({ ...r, kind: 'alert' as const }))]);
    },
    async forget(subscription: string) {
      subscriptions.delete(subscription);
      reminders.delete(subscription);
    },
    async due(now: number, limit: number): Promise<DueReminder[]> {
      return [...reminders.entries()]
        .flatMap(([subscription, list]) =>
          subscriptions.has(subscription)
            ? list.filter((r) => r.at <= now).map((r) => ({ at: r.at, payload: r.payload, subscription, endpoint: subscriptions.get(subscription)! }))
            : [],
        )
        .sort((a, b) => a.at - b.at)
        .slice(0, limit);
    },
    async delivered(subscription: string, at: number) {
      reminders.set(subscription, (reminders.get(subscription) ?? []).filter((r) => r.at !== at));
    },
    async prune(before: number) {
      for (const [subscription, list] of reminders) {
        const kept = list.filter((r) => r.at >= before);
        if (kept.length === 0) reminders.delete(subscription);
        else reminders.set(subscription, kept);
      }
      for (const subscription of subscriptions.keys()) if (!reminders.has(subscription)) subscriptions.delete(subscription);
    },
    async oldest() {
      const times = [...reminders.values()].flat().map((r) => r.at);
      return times.length > 0 ? Math.min(...times) : null;
    },
  };
}
