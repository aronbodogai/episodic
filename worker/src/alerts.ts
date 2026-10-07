import { base64url, encryptPush, fromBase64url } from '../../src/core/push-crypto.ts';

import type { PushStore } from './push.ts';

/**
 * Plus alerts: new seasons and endings of the shows Plus members track. Every ten minutes the
 * cron trigger checks the shows that are due (each about once a day) on TMDB, compares them with
 * the last check, and queues an alert for every browser linked to an interested member. The
 * alert is encrypted for that browser like any web push; the reminder queue delivers it.
 */

export interface ShowState {
  status: string | null;
  seasons: number;
  checkedAt: number;
}

export interface ShowStates {
  load(ids: number[]): Promise<Map<number, ShowState>>;
  save(id: number, state: ShowState): Promise<void>;
}

export interface AlertDeps {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  /** Lets this server call the alert functions in Supabase (private.server_keys holds its hash). */
  ALERT_JOB_KEY: string;
  TMDB_READ_TOKEN: string;
  STATES: ShowStates;
  STORE: PushStore;
  fetch: typeof fetch;
}

/** The parts of TMDB's /tv/{id} answer this uses. */
export interface TmdbShow {
  id: number;
  name: string;
  status: string | null;
  number_of_seasons: number;
  last_air_date: string | null;
  seasons?: { season_number: number; air_date: string | null }[];
}

export interface Alert {
  showId: number;
  kind: 'new_season' | 'ending';
  title: string;
  body: string;
  tag: string;
}

const DAY = 24 * 60 * 60 * 1000;
/** Each run stays well under the Workers Free limit of 50 outgoing requests. */
export const CHECKS_PER_RUN = 30;
const ENDED = ['Ended', 'Canceled'];

function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** What changed since the last look, as alerts. A show seen for the first time has no alerts. */
export function showAlerts(before: ShowState | undefined, show: TmdbShow): Alert[] {
  if (!before) return [];
  const alerts: Alert[] = [];
  if (show.number_of_seasons > before.seasons) {
    const season = show.number_of_seasons;
    const airDate = show.seasons?.find((s) => s.season_number === season)?.air_date;
    alerts.push({
      showId: show.id,
      kind: 'new_season',
      title: `${show.name}: season ${season} is coming`,
      body: airDate ? `It starts ${longDate(airDate)}.` : 'No start date yet. It appears in Upcoming as soon as there is one.',
      tag: `alert-${show.id}-season-${season}`,
    });
  }
  if (show.status && ENDED.includes(show.status) && !ENDED.includes(before.status ?? '')) {
    const cancelled = show.status === 'Canceled';
    alerts.push({
      showId: show.id,
      kind: 'ending',
      title: cancelled ? `${show.name} was cancelled` : `${show.name} has ended`,
      body: show.last_air_date ? `The last episode aired ${longDate(show.last_air_date)}.` : 'No more episodes are coming.',
      tag: `alert-${show.id}-${cancelled ? 'cancelled' : 'ended'}`,
    });
  }
  return alerts;
}

async function rpc<T>(env: AlertDeps, name: string, args: Record<string, unknown>): Promise<T> {
  const res = await env.fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ job_key: env.ALERT_JOB_KEY, ...args }),
  });
  if (!res.ok) throw new Error(`Supabase ${name} answered ${res.status}`);
  return (await res.json()) as T;
}

async function tmdbShow(env: AlertDeps, id: number): Promise<TmdbShow | null> {
  const res = await env.fetch(`https://api.themoviedb.org/3/tv/${id}?language=en-US`, {
    headers: { Authorization: `Bearer ${env.TMDB_READ_TOKEN}`, Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`TMDB answered ${res.status}`);
  return (await res.json()) as TmdbShow;
}

/** A browser's subscription in the delivery queue: a hash of its push address, like the reminders use. */
export async function subscriptionId(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

interface Recipient {
  tmdb_id: number;
  name: string;
  new_seasons: boolean;
  endings: boolean;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Checks the shows that are due and queues alerts for what changed. Run by the cron trigger. */
export async function checkShows(env: AlertDeps, now = Date.now()): Promise<{ checked: number; queued: number }> {
  const shows = await rpc<{ tmdb_id: number; name: string }[]>(env, 'alert_shows', {});
  if (shows.length === 0) return { checked: 0, queued: 0 };
  const states = await env.STATES.load(shows.map((s) => s.tmdb_id));
  const due = shows
    .filter((s) => (states.get(s.tmdb_id)?.checkedAt ?? 0) < now - DAY)
    .sort((a, b) => (states.get(a.tmdb_id)?.checkedAt ?? 0) - (states.get(b.tmdb_id)?.checkedAt ?? 0))
    .slice(0, CHECKS_PER_RUN);

  const alerts: Alert[] = [];
  for (const { tmdb_id: id } of due) {
    let show: TmdbShow | null;
    try {
      show = await tmdbShow(env, id);
    } catch {
      continue; // TMDB hiccup: the show stays due and is checked next run.
    }
    const before = states.get(id);
    if (!show) {
      // Removed from TMDB: look again tomorrow without alerting.
      await env.STATES.save(id, { status: before?.status ?? null, seasons: before?.seasons ?? 0, checkedAt: now });
      continue;
    }
    alerts.push(...showAlerts(before, show));
    await env.STATES.save(id, { status: show.status, seasons: show.number_of_seasons, checkedAt: now });
  }
  if (alerts.length === 0) return { checked: due.length, queued: 0 };

  const recipients = await rpc<Recipient[]>(env, 'alert_recipients', { show_ids: [...new Set(alerts.map((a) => a.showId))] });
  let queued = 0;
  for (const alert of alerts) {
    for (const r of recipients) {
      if (r.tmdb_id !== alert.showId || !(alert.kind === 'new_season' ? r.new_seasons : r.endings)) continue;
      const message = new TextEncoder().encode(JSON.stringify({ title: alert.title, body: alert.body, tag: alert.tag, url: `/tv/${alert.showId}` }));
      const payload = base64url(await encryptPush(message, { p256dh: fromBase64url(r.p256dh), auth: fromBase64url(r.auth) }));
      // Distinct times keep alerts for the same browser apart in the queue.
      await env.STORE.enqueue(await subscriptionId(r.endpoint), r.endpoint, [{ at: now + queued, payload }], now);
      queued++;
    }
  }
  console.log(JSON.stringify({ event: 'alerts_queued', checked: due.length, alerts: alerts.length, queued }));
  return { checked: due.length, queued };
}

/** A push service said the browser is gone: stop sending it alerts. */
export async function forgetTarget(env: AlertDeps, endpoint: string): Promise<void> {
  await rpc(env, 'forget_push_target', { target_endpoint: endpoint });
}
