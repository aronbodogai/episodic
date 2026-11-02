import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { calendarHealth, handleCalendar, type CalendarDeps } from '../src/calendar.ts';
import { cachedHealth, HealthError, runChecks, type HealthReport } from '../src/health.ts';
import { apiHealth, handle, type Deps } from '../src/index.ts';
import { handlePush, LATE_MS, pushChecks } from '../src/push.ts';

import { memoryStore } from './memory-store.ts';

const NOW = Date.UTC(2026, 10, 3, 9, 0);

type Answer = (url: string, init: RequestInit) => Response | Promise<Response>;
const healthy: Answer = () => Response.json({});

/** A fetch that answers by URL and records what was asked. */
function fakeFetch(answer: Answer) {
  const calls: { url: string; init: RequestInit }[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url, init);
  }) as unknown as typeof fetch;
  return { doFetch, calls };
}

const body = async (res: Response) => (await res.json()) as HealthReport;

afterEach(() => mock.restoreAll());

describe('runChecks', () => {
  const pass = { critical: true, run: async () => {} };

  it('is ok when everything passes, and reports latency per check', async () => {
    const report = await runChecks({ a: pass, b: { ...pass, critical: false } }, 'v1', new Date(NOW));
    assert.equal(report.status, 'ok');
    assert.equal(report.version, 'v1');
    assert.equal(report.time, '2026-11-03T09:00:00.000Z');
    assert.deepEqual(Object.keys(report.checks), ['a', 'b']);
    assert.equal(typeof report.checks.a.latencyMs, 'number');
  });

  it('is degraded when only a non-critical check fails, and down when a critical one does', async () => {
    const fail = (critical: boolean) => ({ critical, run: async () => Promise.reject(new HealthError('answered 500')) });
    assert.equal((await runChecks({ a: pass, b: fail(false) }, null)).status, 'degraded');
    const down = await runChecks({ a: fail(true), b: fail(false) }, null);
    assert.equal(down.status, 'down');
    assert.deepEqual(down.checks.a, { status: 'down', critical: true, latencyMs: down.checks.a.latencyMs, error: 'answered 500' });
  });

  it('times out slow checks and aborts their requests', async () => {
    let aborted = false;
    const slow = {
      critical: true,
      timeoutMs: 20,
      run: (signal: AbortSignal) =>
        new Promise<void>((_, reject) => signal.addEventListener('abort', () => ((aborted = true), reject(new Error('aborted'))))),
    };
    const report = await runChecks({ slow }, null);
    assert.equal(report.status, 'down');
    assert.equal(report.checks.slow.error, 'timed out after 20 ms');
    assert.ok(aborted);
  });

  it('hides unexpected error messages', async () => {
    const leaky = { critical: false, run: async () => Promise.reject(new Error('D1_ERROR: no such table: reminders at db 9f3c…')) };
    const report = await runChecks({ leaky }, null);
    assert.equal(report.checks.leaky.error, 'check failed');
    assert.doesNotMatch(JSON.stringify(report), /D1_ERROR|9f3c/);
  });
});

describe('cachedHealth', () => {
  it('runs once per period, sharing a run in progress', async () => {
    let runs = 0;
    const get = cachedHealth(async () => {
      runs++;
      return runChecks({}, null);
    }, 1000);
    await Promise.all([get(null, 0), get(null, 10), get(null, 999)]);
    assert.equal(runs, 1);
    await get(null, 1000);
    assert.equal(runs, 2);
  });
});

describe('GET /health on the API', () => {
  function env(overrides: Partial<Deps> = {}): Deps {
    return {
      GITHUB_API_URL: 'https://api.github.com',
      GITHUB_REPO: 'me/feedback',
      GITHUB_TOKEN: 'gh-token',
      REPORT_SECRET: 'report-secret',
      TMDB_BASE_URL: 'https://api.themoviedb.org/3',
      TMDB_READ_TOKEN: 'tmdb-token',
      FEEDBACK_LIMITER: { limit: async () => ({ success: true }) },
      SCREENSHOTS: { put: async () => null, get: async () => null, head: async () => null },
      APPLE_CLIENT_ID: 'com.aroncreates.episodic',
      APPLE_TEAM_ID: '',
      APPLE_KEY_ID: '',
      APPLE_LIMITER: { limit: async () => ({ success: true }) },
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      TVMAZE_BASE_URL: 'https://api.tvmaze.com',
      CF_VERSION_METADATA: { id: 'version-1' },
      ...overrides,
    };
  }

  function answerWith(answer: Answer) {
    const { doFetch, calls } = fakeFetch(answer);
    mock.method(globalThis, 'fetch', doFetch);
    return calls;
  }

  const get = (method = 'GET') => new Request('https://api.episodic.example/health', { method });

  beforeEach(() => apiHealth.clear());

  it('answers 200 and ok when every dependency answers', async () => {
    const calls = answerWith(healthy);
    const res = await handle(get(), env());
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    const report = await body(res);
    assert.equal(report.status, 'ok');
    assert.equal(report.version, 'version-1');
    assert.deepEqual(Object.keys(report.checks).sort(), ['github', 'screenshots', 'secrets', 'supabase', 'tmdb', 'tvmaze']);
    assert.deepEqual(calls.map((c) => c.url).sort(), [
      'https://api.github.com/repos/me/feedback',
      'https://api.themoviedb.org/3/configuration',
      'https://api.tvmaze.com/shows/1',
      'https://project.supabase.co/rest/v1/rpc/calendar_feed',
    ]);
  });

  it('answers 200 and degraded when only TVmaze, GitHub or the screenshot bucket fails', async () => {
    answerWith((url) => (url.includes('tvmaze') || url.includes('github') ? new Response('nope', { status: 500 }) : healthy(url, {})));
    const res = await handle(get(), env({ SCREENSHOTS: { put: async () => null, get: async () => null, head: async () => Promise.reject(new Error('R2 down')) } }));
    assert.equal(res.status, 200);
    const report = await body(res);
    assert.equal(report.status, 'degraded');
    assert.equal(report.checks.tvmaze.error, 'answered 500');
    assert.equal(report.checks.screenshots.error, 'check failed');
    assert.equal(report.checks.tmdb.status, 'ok');
  });

  it('answers 503 and down when TMDB rejects the token, without showing it', async () => {
    answerWith((url) => (url.includes('themoviedb') ? new Response('{"status_message":"Invalid API key"}', { status: 401 }) : healthy(url, {})));
    const res = await handle(get(), env());
    assert.equal(res.status, 503);
    const report = await body(res);
    assert.equal(report.status, 'down');
    assert.equal(report.checks.tmdb.error, 'answered 401');
    assert.doesNotMatch(JSON.stringify(report), /tmdb-token|gh-token|report-secret|Invalid API key/);
  });

  it('answers 503 when a required secret is missing, without naming it', async () => {
    answerWith(healthy);
    const report = await body(await handle(get(), env({ REPORT_SECRET: '' })));
    assert.equal(report.status, 'down');
    assert.equal(report.checks.secrets.error, '1 of 3 not set');
  });

  it('answers 503 when TMDB is unreachable', async () => {
    answerWith((url) => (url.includes('themoviedb') ? Promise.reject(new TypeError('fetch failed')) : healthy(url, {})));
    const report = await body(await handle(get(), env()));
    assert.equal(report.status, 'down');
    assert.equal(report.checks.tmdb.error, 'unreachable');
  });

  it('serves repeated polls from the cache, and HEAD without a body', async () => {
    const calls = answerWith(healthy);
    await handle(get(), env());
    const head = await handle(get('HEAD'), env());
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal(calls.length, 4);
  });
});

describe('GET /health on the push server', () => {
  async function vapidKey(): Promise<string> {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    return JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  }

  async function env(answer: Answer = healthy, overrides: Record<string, unknown> = {}) {
    const store = memoryStore();
    const { doFetch, calls } = fakeFetch(answer);
    return {
      calls,
      store,
      deps: {
        STORE: store,
        VAPID_PRIVATE_KEY: await vapidKey(),
        SUPABASE_URL: 'https://project.supabase.co',
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
        ALERT_JOB_KEY: 'job-key',
        TMDB_READ_TOKEN: 'tmdb-token',
        fetch: doFetch,
        ...overrides,
      },
    };
  }

  it('is ok with an empty queue, and checks the alert job key with Supabase', async () => {
    const { deps, calls } = await env();
    const report = await runChecks(pushChecks(deps, NOW), null);
    assert.equal(report.status, 'ok');
    const rpc = calls.find((c) => c.url.endsWith('/rpc/forget_push_target'));
    assert.deepEqual(JSON.parse(String(rpc?.init.body)), { job_key: 'job-key', target_endpoint: 'https://health.invalid/' });
  });

  it('is degraded when the queue is late or Supabase refuses the job key', async () => {
    const { deps, store } = await env((url) => (url.includes('supabase') ? new Response('', { status: 401 }) : healthy(url, {})));
    await store.enqueue('sub', 'https://fcm.googleapis.com/fcm/send/x', [{ at: NOW - LATE_MS - 60_000, payload: 'abc' }], NOW);
    const report = await runChecks(pushChecks(deps, NOW), null);
    assert.equal(report.status, 'degraded');
    assert.equal(report.checks.delivery.error, '16 min behind');
    assert.equal(report.checks.supabase.error, 'answered 401');
  });

  it('is fine with reminders that are due soon or only just due', async () => {
    const { deps, store } = await env();
    await store.enqueue('sub', 'https://fcm.googleapis.com/fcm/send/x', [{ at: NOW - 60_000, payload: 'abc' }], NOW);
    assert.equal((await runChecks(pushChecks(deps, NOW), null)).status, 'ok');
  });

  it('is down when D1 fails or the VAPID key is broken', async () => {
    const broken = await env();
    broken.store.oldest = async () => Promise.reject(new Error('D1_ERROR'));
    const dbDown = await runChecks(pushChecks(broken.deps, NOW), null);
    assert.equal(dbDown.status, 'down');
    assert.equal(dbDown.checks.database.error, 'check failed');
    assert.equal(dbDown.checks.delivery.error, 'database unavailable');

    const { deps } = await env(healthy, { VAPID_PRIVATE_KEY: '' });
    const vapidDown = await runChecks(pushChecks(deps, NOW), null);
    assert.equal(vapidDown.status, 'down');
    assert.equal(vapidDown.checks.vapid.error, 'key missing or invalid');
  });

  it('answers 503 for a down report and 404 where health isn’t wired up', async () => {
    const { deps } = await env();
    const report: HealthReport = { status: 'down', checks: {}, version: null, time: new Date(NOW).toISOString() };
    const push = { ...deps, VAPID_SUBJECT: 'mailto:test@example.com', PUSH_LIMITER: { limit: async () => ({ success: true }) } };
    const res = await handlePush(new Request('https://push.test/health'), { ...push, health: async () => report });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), report);
    assert.equal((await handlePush(new Request('https://push.test/health'), push)).status, 404);
  });
});

describe('GET /health on the calendar server', () => {
  function env(answer: Answer): CalendarDeps {
    return { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', fetch: fakeFetch(answer).doFetch };
  }
  const get = () => new Request('https://calendar.test/health');

  beforeEach(() => calendarHealth.clear());

  it('answers 200 when Supabase answers', async () => {
    const res = await handleCalendar(get(), env(() => Response.json(null)));
    assert.equal(res.status, 200);
    assert.equal((await body(res)).status, 'ok');
  });

  it('answers 503 when Supabase fails', async () => {
    const res = await handleCalendar(get(), env(() => new Response('upstream connect error', { status: 502 })));
    assert.equal(res.status, 503);
    const report = await body(res);
    assert.equal(report.checks.supabase.error, 'answered 502');
  });
});
