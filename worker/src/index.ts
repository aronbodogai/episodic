import { revokeWithCode, type AppleConfig } from './apple.ts';
import { cachedHealth, configured, healthResponse, reachable, runChecks, supabase, tmdb } from './health.ts';
import { issueBody, issueLabels, issueTitle, LIMITS, parseFeedback, statusFromIssue } from './feedback.ts';
import { signReport, verifyReport } from './token.ts';

/**
 * The app's API: turns in-app feedback into GitHub issues, hands out remote config (a rotatable
 * TMDB token), and revokes Sign in with Apple when someone deletes their account. It never
 * writes to Supabase: /health only checks that the app can reach it.
 *
 * Routes:
 *   GET  /config            remote config for the app
 *   POST /feedback          create a report, returns { number, token }
 *   GET  /feedback/:token   status of one report
 *   GET  /s/:key            a screenshot attached to a report
 *   POST /apple/revoke      revoke Sign in with Apple, given { code } from a fresh sign-in
 *   GET  /health            what the app depends on, for a status page (see health.ts)
 */

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface ScreenshotStore {
  put(key: string, value: ArrayBuffer | ArrayBufferView, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
  head(key: string): Promise<unknown>;
}

/** The parts of `Env` the handlers use, so tests can pass small fakes. */
export interface Deps {
  GITHUB_API_URL: string;
  GITHUB_REPO: string;
  GITHUB_TOKEN: string;
  REPORT_SECRET: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  SCREENSHOTS: ScreenshotStore;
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

function github(env: Deps, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'episodic-feedback-worker',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}

async function createReport(request: Request, env: Deps, origin: string): Promise<Response> {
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

  let screenshotUrl: string | null = null;
  if (input.screenshot) {
    const key = `${crypto.randomUUID()}.${input.screenshot.contentType === 'image/png' ? 'png' : 'jpg'}`;
    await env.SCREENSHOTS.put(key, input.screenshot.bytes, { httpMetadata: { contentType: input.screenshot.contentType } });
    screenshotUrl = `${origin}/s/${key}`;
  }

  const res = await github(env, '/issues', {
    method: 'POST',
    body: JSON.stringify({ title: issueTitle(input), body: issueBody(input, screenshotUrl), labels: issueLabels(input) }),
  });
  if (!res.ok) {
    log('github_create_failed', { status: res.status });
    return json({ error: "Couldn't file the report. Try again later." }, 502);
  }
  const issue = (await res.json()) as { number: number };
  log('report_created', { number: issue.number, type: input.type, screenshot: screenshotUrl !== null });
  return json({ number: issue.number, token: await signReport(issue.number, env.REPORT_SECRET) }, 201);
}

async function reportStatus(token: string, env: Deps): Promise<Response> {
  const number = await verifyReport(token, env.REPORT_SECRET);
  if (number === null) return json({ error: 'Unknown report.' }, 404);
  const res = await github(env, `/issues/${number}`);
  if (!res.ok) {
    log('github_get_failed', { status: res.status, number });
    return json({ error: "Couldn't load the report." }, 502);
  }
  const issue = (await res.json()) as { state: string; labels: (string | { name?: string })[] };
  // No caching: people pull to refresh right after a status change.
  return json(statusFromIssue(issue), 200, { 'Cache-Control': 'no-store' });
}

async function screenshot(key: string, env: Deps): Promise<Response> {
  const object = await env.SCREENSHOTS.get(key);
  if (!object) return json({ error: 'Not found.' }, 404);
  return new Response(object.body, {
    headers: { 'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' },
  });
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
 * feedback (GitHub, screenshots), air times (TVmaze) or Plus cloud sync (Supabase).
 */
export const apiHealth = cachedHealth((env: Deps) =>
  runChecks(
    {
      secrets: configured(true, { GITHUB_TOKEN: env.GITHUB_TOKEN, REPORT_SECRET: env.REPORT_SECRET, TMDB_READ_TOKEN: env.TMDB_READ_TOKEN }),
      tmdb: tmdb(true, fetchNow, env.TMDB_BASE_URL, env.TMDB_READ_TOKEN),
      tvmaze: reachable(false, fetchNow, `${env.TVMAZE_BASE_URL}/shows/1`),
      supabase: supabase(false, fetchNow, env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY),
      // The token can read the feedback repository.
      github: reachable(false, ((_, init) => github(env, '', init)) as typeof fetch, ''),
      screenshots: { critical: false, run: async () => void (await env.SCREENSHOTS.head('health-check')) },
    },
    env.CF_VERSION_METADATA?.id ?? null,
  ),
);

export async function handle(request: Request, env: Deps): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/config' && request.method === 'GET') {
      return json({ tmdbBaseUrl: env.TMDB_BASE_URL, tmdbToken: env.TMDB_READ_TOKEN }, 200, { 'Cache-Control': 'public, max-age=3600' });
    }
    if (url.pathname === '/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return healthResponse(await apiHealth(env), request, CORS);
    }
    if (url.pathname === '/feedback' && request.method === 'POST') return await createReport(request, env, url.origin);
    if (url.pathname === '/apple/revoke' && request.method === 'POST') return await revokeApple(request, env);

    const status = /^\/feedback\/([0-9]+\.[A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (status && request.method === 'GET') return await reportStatus(status[1], env);

    const shot = /^\/s\/([0-9a-f-]{36}\.(?:png|jpg))$/.exec(url.pathname);
    if (shot && request.method === 'GET') return await screenshot(shot[1], env);

    return json({ error: 'Not found.' }, 404);
  } catch (error) {
    log('unhandled_error', { path: url.pathname, message: error instanceof Error ? error.message : String(error) });
    return json({ error: 'Something went wrong.' }, 500);
  }
}

export default {
  fetch: (request, env) => handle(request, env),
} satisfies ExportedHandler<Env>;
