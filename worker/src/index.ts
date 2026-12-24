import { revokeWithCode, type AppleConfig } from './apple.ts';
import { cachedHealth, configured, healthResponse, reachable, runChecks, supabase, tmdb } from './health.ts';
import { LIMITS, newReportId, parseFeedback, slackMessage } from './feedback.ts';
import { isHuman, type HumanDeps } from './human.ts';
import { MAX_ANSWER, MAX_EVENT, takeAnswer, takeEvent, type SlackDeps } from './slack.ts';

/**
 * The app's API: posts in-app feedback to a Slack channel, runs the bot that answers it there, hands out remote config (a rotatable
 * TMDB token), and revokes Sign in with Apple when someone deletes their account. It never
 * writes to Supabase: /health only checks that the app can reach it.
 *
 * Routes:
 *   GET  /config            remote config for the app
 *   POST /feedback          send a report with a CAPTCHA token, returns { id }
 *   POST /apple/revoke      revoke Sign in with Apple, given { code } from a fresh sign-in
 *   POST /slack/events      what Slack tells the bot (see slack.ts)
 *   POST /slack/answer      what a Claude run found out
 *   GET  /health            what the app depends on, for a status page (see health.ts)
 */

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The parts of `Env` the handlers use, so tests can pass small fakes. */
export interface Deps extends SlackDeps, HumanDeps {
  /** A Slack incoming webhook. Anyone who has it can post to the channel, so it's a secret. */
  SLACK_WEBHOOK_URL: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  FEEDBACK_LIMITER: RateLimiter;
  APPLE_CLIENT_ID: string;
  APPLE_TEAM_ID: string;
  APPLE_KEY_ID: string;
  /** Unset until Sign in with Apple is set up; /apple/revoke answers 503 without it. */
  APPLE_PRIVATE_KEY?: string;
  APPLE_LIMITER: RateLimiter;
  /** Only for /health: the app talks to Supabase and TVmaze itself. */
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  TVMAZE_BASE_URL: string;
  CF_VERSION_METADATA?: { id: string };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...headers },
  });
}

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ event, ...fields }));
}

/** Reads the body as text, giving up once it passes `max` bytes instead of buffering everything. */
async function readLimited(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? '0') > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Longest wait for another service. The app gives up after 15 seconds, so answer before that. */
const UPSTREAM_TIMEOUT_MS = 10_000;

async function createReport(request: Request, env: Deps): Promise<Response> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success } = await env.FEEDBACK_LIMITER.limit({ key: ip });
  if (!success) return json({ error: 'Too many reports. Try again later.' }, 429);

  const text = await readLimited(request, LIMITS.bodyBytes);
  if (text === null) return json({ error: 'Report is too large.' }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: 'Body must be JSON.' }, 400);
  }
  const parsed = parseFeedback(raw);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const input = parsed.value;

  try {
    if (!(await isHuman((raw as { token?: unknown }).token, ip, env))) {
      log('report_refused');
      return json({ error: 'The check that you are a person failed. Reload the page and try again.' }, 403);
    }
  } catch (error) {
    log('captcha_failed', { reason: error instanceof Error ? error.message : 'unknown' });
    return json({ error: "Couldn't check the report. Try again later." }, 502);
  }

  const id = newReportId();
  let failure: number | string | null = null;
  try {
    const res = await fetch(env.SLACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(slackMessage(id, input)),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) failure = res.status;
    await res.body?.cancel();
  } catch (error) {
    // Only the kind of error: its message can hold the webhook's address.
    failure = error instanceof Error ? error.name : 'unknown';
  }
  if (failure !== null) {
    log('slack_post_failed', { reason: failure });
    return json({ error: "Couldn't send the report. Try again later." }, 502);
  }
  log('report_created', { id, type: input.type });
  return json({ id }, 201);
}

function appleConfig(env: Deps): AppleConfig | null {
  const { APPLE_CLIENT_ID: clientId, APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId, APPLE_PRIVATE_KEY: privateKey } = env;
  return clientId && teamId && keyId && privateKey ? { clientId, teamId, keyId, privateKey } : null;
}

async function revokeApple(request: Request, env: Deps): Promise<Response> {
  const config = appleConfig(env);
  if (!config) return json({ error: "Sign in with Apple isn't set up on Episodic's server." }, 503);
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success } = await env.APPLE_LIMITER.limit({ key: ip });
  if (!success) return json({ error: 'Too many tries. Wait a minute and try again.' }, 429);

  const text = await readLimited(request, 4096);
  if (text === null) return json({ error: 'Request is too large.' }, 413);
  let code: unknown;
  try {
    code = (JSON.parse(text) as { code?: unknown }).code;
  } catch {
    return json({ error: 'Body must be JSON.' }, 400);
  }
  if (typeof code !== 'string' || !code || code.length > 1024) return json({ error: 'Missing Apple authorization code.' }, 400);

  const result = await revokeWithCode(code, config);
  if (result.ok) {
    log('apple_revoked');
    return json({ revoked: true });
  }
  log('apple_revoke_failed', { step: result.step, status: result.status, error: result.error });
  // invalid_grant: the code expired, was already used, or wasn't made for this app.
  if (result.error === 'invalid_grant') return json({ error: "Apple didn't accept that sign-in. Try again." }, 400);
  return json({ error: "Couldn't reach Apple. Try again later." }, 502);
}

const fetchNow: typeof fetch = (input, init) => fetch(input, init);

/**
 * TMDB is critical: without it the app has nothing to show. Each of the others breaks one feature:
 * air times (TVmaze) or Plus cloud sync (Supabase).
 */
export const apiHealth = cachedHealth((env: Deps) =>
  runChecks(
    {
      secrets: configured(true, {
        SLACK_WEBHOOK_URL: env.SLACK_WEBHOOK_URL,
        TMDB_READ_TOKEN: env.TMDB_READ_TOKEN,
        TURNSTILE_SECRET: env.TURNSTILE_SECRET,
      }),
      tmdb: tmdb(true, fetchNow, env.TMDB_BASE_URL, env.TMDB_READ_TOKEN),
      tvmaze: reachable(false, fetchNow, `${env.TVMAZE_BASE_URL}/shows/1`),
      supabase: supabase(false, fetchNow, env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY),
      // Slack has no way to try a webhook without posting, so only its presence is checked, above.
    },
    env.CF_VERSION_METADATA?.id ?? null,
  ),
);

export async function handle(request: Request, env: Deps, later: (work: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/config' && request.method === 'GET') {
      return json({ tmdbBaseUrl: env.TMDB_BASE_URL, tmdbToken: env.TMDB_READ_TOKEN }, 200, { 'Cache-Control': 'public, max-age=3600' });
    }
    if (url.pathname === '/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return healthResponse(await apiHealth(env), request, CORS);
    }
    if (url.pathname === '/feedback' && request.method === 'POST') return await createReport(request, env);
    if (url.pathname === '/apple/revoke' && request.method === 'POST') return await revokeApple(request, env);
    if (url.pathname === '/slack/events' && request.method === 'POST') {
      const body = await readLimited(request, MAX_EVENT);
      return body === null ? json({ error: 'Event is too large.' }, 413) : await takeEvent(request, body, env, later);
    }
    if (url.pathname === '/slack/answer' && request.method === 'POST') {
      const body = await readLimited(request, MAX_ANSWER);
      return body === null ? json({ error: 'The answer is too large.' }, 413) : await takeAnswer(body, env);
    }

    return json({ error: 'Not found.' }, 404);
  } catch (error) {
    log('unhandled_error', { path: url.pathname, message: error instanceof Error ? error.message : String(error) });
    return json({ error: 'Something went wrong.' }, 500);
  }
}

export default {
  fetch: (request, env, ctx) => handle(request, env, (work) => ctx.waitUntil(work)),
} satisfies ExportedHandler<Env>;
