import { checkShows, forgetTarget, subscriptionId, type AlertDeps } from './alerts.ts';
import { cachedHealth, configured, HealthError, healthResponse, runChecks, supabaseRpc, tmdb, type Check, type HealthReport } from './health.ts';
import { d1ShowStates, d1Store } from './push-store.ts';
import { fromBase64url, vapidAuthorization, vapidPublicKey } from './vapid.ts';

/**
 * Delivers the web app's reminders and Plus alerts. The web app uploads reminders already
 * encrypted for its own browser (src/core/push-crypto.ts in the app), so this server only keeps
 * push addresses, delivery times and messages it can't read. Plus alerts (alerts.ts) join the
 * same queue. A cron trigger sends what's due every minute, and checks shows every ten.
 *
 * Routes:
 *   GET    /key       the public key browsers subscribe with
 *   PUT    /schedule  replace one browser's reminders: { endpoint, reminders: [{ at, payload }] }
 *   DELETE /schedule  forget one browser: { endpoint }
 *   POST   /test      deliver one message right away: { endpoint, payload }
 *   GET    /health    whether reminders and alerts can go out, for a status page (see health.ts)
 */

export interface Reminder {
  /** When to deliver it, in milliseconds since 1970. */
  at: number;
  /** The encrypted message (aes128gcm), base64url. */
  payload: string;
}

export interface DueReminder extends Reminder {
  subscription: string;
  endpoint: string;
}

export interface PushStore {
  /** Replaces one browser's reminders; its queued alerts stay. */
  replace(subscription: string, endpoint: string, reminders: Reminder[], now: number): Promise<void>;
  /** Queues Plus alerts for one browser. */
  enqueue(subscription: string, endpoint: string, alerts: Reminder[], now: number): Promise<void>;
  forget(subscription: string): Promise<void>;
  due(now: number, limit: number): Promise<DueReminder[]>;
  delivered(subscription: string, at: number): Promise<void>;
  /** Drops reminders due before `before` and browsers with nothing left to deliver. */
  prune(before: number): Promise<void>;
  /** When the earliest queued reminder or alert is due, or null when the queue is empty. */
  oldest(): Promise<number | null>;
}

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The parts of the environment the handlers use, so tests can pass small fakes. */
export interface PushDeps {
  STORE: PushStore;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  PUSH_LIMITER: RateLimiter;
  fetch: typeof fetch;
  /** Tells Supabase a browser is gone, so it stops getting Plus alerts. */
  forgetTarget?: (endpoint: string) => Promise<void>;
  /** Answers GET /health; without it the route is a 404. */
  health?: () => Promise<HealthReport>;
}

export const LIMITS = {
  reminders: 64,
  /** Push services accept 4096-byte bodies, which is 5462 characters of base64url. */
  payloadChars: 5462,
  endpointChars: 1024,
  bodyBytes: 512 * 1024,
  horizonMs: 70 * 24 * 60 * 60 * 1000,
};

/** How long the push service may hold a message for an offline browser, in seconds. */
const TTL = 12 * 60 * 60;
/** Reminders that couldn't be delivered within 12 hours are dropped. */
const STALE_MS = TTL * 1000;
/** Workers Free allows 50 outgoing requests per run; what doesn't fit goes out a minute later. */
export const SENDS_PER_RUN = 40;

/** Push services of the browsers Episodic supports. Pushes never go anywhere else. */
const PUSH_SERVICES = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS } });
}

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ event, ...fields }));
}

export function validEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > LIMITS.endpointChars) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && PUSH_SERVICES.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

const validPayload = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= LIMITS.payloadChars && /^[A-Za-z0-9_-]+$/.test(value);

export function parseSchedule(body: unknown, now: number): { endpoint: string; reminders: Reminder[] } | null {
  if (!body || typeof body !== 'object') return null;
  const { endpoint, reminders } = body as { endpoint?: unknown; reminders?: unknown };
  if (!validEndpoint(endpoint) || !Array.isArray(reminders) || reminders.length > LIMITS.reminders) return null;
  const byTime = new Map<number, Reminder>();
  for (const item of reminders) {
    const { at, payload } = (item ?? {}) as { at?: unknown; payload?: unknown };
    if (typeof at !== 'number' || !Number.isInteger(at) || at < now - STALE_MS || at > now + LIMITS.horizonMs) return null;
    if (!validPayload(payload)) return null;
    byTime.set(at, { at, payload });
  }
  return { endpoint, reminders: [...byTime.values()] };
}

async function readJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? '0') > LIMITS.bodyBytes) return null;
  const text = await request.text();
  if (text.length > LIMITS.bodyBytes) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Sends one encrypted message to a browser's push service. */
async function send(env: PushDeps, endpoint: string, payload: string, now: number, cache = new Map<string, string>()): Promise<Response> {
  const origin = new URL(endpoint).origin;
  let authorization = cache.get(origin);
  if (!authorization) {
    authorization = await vapidAuthorization(endpoint, JSON.parse(env.VAPID_PRIVATE_KEY) as JsonWebKey, env.VAPID_SUBJECT, now);
    cache.set(origin, authorization);
  }
  return env.fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      TTL: String(TTL),
      Urgency: 'normal',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
    },
    body: fromBase64url(payload),
  });
}

/** Delivers everything that's due. Run by the cron trigger. */
export async function deliverDue(env: PushDeps, now = Date.now()): Promise<{ sent: number; dropped: number; retry: number }> {
  await env.STORE.prune(now - STALE_MS);
  const due = await env.STORE.due(now, SENDS_PER_RUN);
  const cache = new Map<string, string>();
  const result = { sent: 0, dropped: 0, retry: 0 };
  for (const reminder of due) {
    let status: number;
    try {
      status = (await send(env, reminder.endpoint, reminder.payload, now, cache)).status;
    } catch {
      status = 0;
    }
    if (status >= 200 && status < 300) {
      await env.STORE.delivered(reminder.subscription, reminder.at);
      result.sent++;
    } else if (status === 403 || status === 404 || status === 410) {
      // The browser unsubscribed, or subscribed with another key: nothing will reach it any more.
      await env.STORE.forget(reminder.subscription);
      await env.forgetTarget?.(reminder.endpoint).catch(() => {});
      result.dropped++;
    } else if (status === 400 || status === 413) {
      await env.STORE.delivered(reminder.subscription, reminder.at);
      result.dropped++;
    } else {
      // Rate limited or a server error: try again next run, until the reminder goes stale.
      result.retry++;
    }
  }
  if (due.length > 0) log('push_delivery', result);
  return result;
}

export async function handlePush(request: Request, env: PushDeps, now = Date.now()): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/health' && env.health && (request.method === 'GET' || request.method === 'HEAD')) {
      return healthResponse(await env.health(), request, CORS);
    }
    if (url.pathname === '/key' && request.method === 'GET') {
      return json({ publicKey: vapidPublicKey(JSON.parse(env.VAPID_PRIVATE_KEY) as JsonWebKey) });
    }

    const writes = ['/schedule', '/test'];
    if (!writes.includes(url.pathname)) return json({ error: 'Not found.' }, 404);
    const { success } = await env.PUSH_LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
    if (!success) return json({ error: 'Too many requests. Try again in a minute.' }, 429);
    const body = await readJson(request);

    if (url.pathname === '/schedule' && request.method === 'PUT') {
      const schedule = parseSchedule(body, now);
      if (!schedule) return json({ error: 'Invalid schedule.' }, 400);
      await env.STORE.replace(await subscriptionId(schedule.endpoint), schedule.endpoint, schedule.reminders, now);
      return json({ scheduled: schedule.reminders.length });
    }
    if (url.pathname === '/schedule' && request.method === 'DELETE') {
      const endpoint = (body as { endpoint?: unknown } | null)?.endpoint;
      if (!validEndpoint(endpoint)) return json({ error: 'Invalid endpoint.' }, 400);
      await env.STORE.forget(await subscriptionId(endpoint));
      return new Response(null, { status: 204, headers: CORS });
    }
    if (url.pathname === '/test' && request.method === 'POST') {
      const { endpoint, payload } = (body ?? {}) as { endpoint?: unknown; payload?: unknown };
      if (!validEndpoint(endpoint) || !validPayload(payload)) return json({ error: 'Invalid test message.' }, 400);
      const response = await send(env, endpoint, payload, now);
      if (!response.ok) log('push_test_failed', { status: response.status });
      return response.ok ? json({ delivered: true }) : json({ error: 'The browser’s push service refused the message.', status: response.status }, 502);
    }
    return json({ error: 'Not found.' }, 404);
  } catch (error) {
    log('unhandled_error', { path: url.pathname, message: error instanceof Error ? error.message : String(error) });
    return json({ error: 'Something went wrong.' }, 500);
  }
}

/** A reminder this late means the every-minute cron has stopped, or push services keep refusing. */
export const LATE_MS = 15 * 60 * 1000;

/**
 * The database and the VAPID key are critical: without them nothing is delivered. A late queue,
 * Supabase (which the job key must open) and TMDB only stop Plus alerts or delay delivery.
 */
export function pushChecks(env: { STORE: PushStore; VAPID_PRIVATE_KEY: string } & Omit<AlertDeps, 'STATES' | 'STORE'>, now = Date.now()): Record<string, Check> {
  let oldest: Promise<number | null> | undefined;
  const queue = () => (oldest ??= env.STORE.oldest());
  return {
    database: { critical: true, run: async () => void (await queue()) },
    vapid: {
      critical: true,
      async run() {
        try {
          vapidPublicKey(JSON.parse(env.VAPID_PRIVATE_KEY) as JsonWebKey);
        } catch {
          throw new HealthError('key missing or invalid');
        }
      },
    },
    delivery: {
      critical: false,
      async run() {
        const at = await queue().catch(() => {
          throw new HealthError('database unavailable');
        });
        if (at !== null && at < now - LATE_MS) throw new HealthError(`${Math.round((now - at) / 60_000)} min behind`);
      },
    },
    secrets: configured(false, { ALERT_JOB_KEY: env.ALERT_JOB_KEY, TMDB_READ_TOKEN: env.TMDB_READ_TOKEN }),
    // Deletes nothing, since no browser has that address, but checks the job key: a 401 or 403
    // means its hash in private.server_keys doesn't match.
    supabase: supabaseRpc(false, env.fetch, env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, 'forget_push_target', {
      job_key: env.ALERT_JOB_KEY,
      target_endpoint: 'https://health.invalid/',
    }),
    tmdb: tmdb(false, env.fetch, 'https://api.themoviedb.org/3', env.TMDB_READ_TOKEN),
  };
}

interface PushEnv {
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  DB: D1Database;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  PUSH_LIMITER: RateLimiter;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  ALERT_JOB_KEY: string;
  TMDB_READ_TOKEN: string;
}

const alertDeps = (env: PushEnv): AlertDeps => ({
  SUPABASE_URL: env.SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY,
  ALERT_JOB_KEY: env.ALERT_JOB_KEY,
  TMDB_READ_TOKEN: env.TMDB_READ_TOKEN,
  STATES: d1ShowStates(env.DB),
  STORE: d1Store(env.DB),
  fetch: (input, init) => fetch(input, { signal: AbortSignal.timeout(10_000), ...init }),
});

const deps = (env: PushEnv): PushDeps => ({
  STORE: d1Store(env.DB),
  VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: env.VAPID_SUBJECT,
  PUSH_LIMITER: env.PUSH_LIMITER,
  fetch: (input, init) => fetch(input, { signal: AbortSignal.timeout(10_000), ...init }),
  forgetTarget: (endpoint) => forgetTarget(alertDeps(env), endpoint),
  health: () => pushHealth(env),
});

const pushHealth = cachedHealth((env: PushEnv) => runChecks(pushChecks({ ...alertDeps(env), VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY }), env.CF_VERSION_METADATA?.id ?? null));

/** The cron that checks shows for Plus alerts. The other one, every minute, delivers what's due. */
const ALERTS_CRON = '*/10 * * * *';

export default {
  fetch: (request, env) => handlePush(request, deps(env)),
  scheduled: (controller, env, ctx) => {
    ctx.waitUntil(controller.cron === ALERTS_CRON ? checkShows(alertDeps(env)) : deliverDue(deps(env)));
  },
} satisfies ExportedHandler<PushEnv>;
