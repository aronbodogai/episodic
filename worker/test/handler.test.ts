import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { handle, type Deps } from '../src/index.ts';
import { verifyReport } from '../src/token.ts';

function fakeEnv(overrides: { allow?: boolean } = {}) {
  const stored = new Map<string, { value: unknown; contentType?: string }>();
  const env: Deps = {
    GITHUB_API_URL: 'https://api.github.com',
    GITHUB_REPO: 'me/feedback',
    GITHUB_TOKEN: 'gh-token',
    REPORT_SECRET: 'report-secret',
    TMDB_BASE_URL: 'https://api.themoviedb.org/3',
    TMDB_READ_TOKEN: 'tmdb-token',
    FEEDBACK_LIMITER: { limit: async () => ({ success: overrides.allow ?? true }) },
    SCREENSHOTS: {
      put: async (key, value, options) => {
        stored.set(key, { value, contentType: options?.httpMetadata?.contentType });
        return null;
      },
      get: async () => null,
      head: async () => null,
    },
    APPLE_CLIENT_ID: 'com.aroncreates.episodic',
    APPLE_TEAM_ID: '',
    APPLE_KEY_ID: '',
    APPLE_LIMITER: { limit: async () => ({ success: true }) },
  };
  return { env, stored };
}

function post(body: unknown): Request {
  return new Request('https://api.episodic.example/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
    body: JSON.stringify(body),
  });
}

afterEach(() => mock.restoreAll());

describe('POST /feedback', () => {
  it('stores the screenshot, opens an issue and returns a working token', async () => {
    const calls: { url: string; body: { title: string; body: string; labels: string[] } }[] = [];
    mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ number: 128 }), { status: 201 });
    });
    const { env, stored } = fakeEnv();

    const res = await handle(
      post({ type: 'bug', text: 'Season 3 shows 0/8', screenshot: { base64: btoa('jpeg'), mimeType: 'image/jpeg' } }),
      env,
    );

    assert.equal(res.status, 201);
    const data = (await res.json()) as { number: number; token: string };
    assert.equal(data.number, 128);
    assert.equal(await verifyReport(data.token, 'report-secret'), 128);
    assert.equal(stored.size, 1);
    assert.equal(calls[0].url, 'https://api.github.com/repos/me/feedback/issues');
    assert.equal(calls[0].body.title, '[Bug] Season 3 shows 0/8');
    assert.match(calls[0].body.body, /Screenshot: https:\/\/api\.episodic\.example\/s\/[0-9a-f-]{36}\.jpg/);
  });

  it('answers 429 when the rate limit is hit', async () => {
    const res = await handle(post({ type: 'bug', text: 'Season 3 shows 0/8' }), fakeEnv({ allow: false }).env);
    assert.equal(res.status, 429);
  });

  it('refuses bodies over the size limit without reading them', async () => {
    const res = await handle(post({ type: 'bug', text: 'x'.repeat(3_000_000) }), fakeEnv().env);
    assert.equal(res.status, 413);
  });

  it('reports a GitHub failure as 502', async () => {
    mock.method(globalThis, 'fetch', async () => new Response('nope', { status: 500 }));
    const res = await handle(post({ type: 'idea', text: 'Widgets please' }), fakeEnv().env);
    assert.equal(res.status, 502);
  });
});

describe('GET /feedback/:token and /config', () => {
  it('returns status for a valid token and 404 for a forged one', async () => {
    mock.method(globalThis, 'fetch', async () =>
      new Response(JSON.stringify({ state: 'open', labels: [{ name: 'planned' }] }), { status: 200 }),
    );
    const { env } = fakeEnv();
    const { signReport } = await import('../src/token.ts');
    const token = await signReport(7, 'report-secret');

    const ok = await handle(new Request(`https://api.episodic.example/feedback/${token}`), env);
    assert.deepEqual(await ok.json(), { status: 'planned', fixedIn: null });

    const forged = await handle(new Request(`https://api.episodic.example/feedback/7.${'A'.repeat(43)}`), env);
    assert.equal(forged.status, 404);
  });

  it('serves remote config', async () => {
    const res = await handle(new Request('https://api.episodic.example/config'), fakeEnv().env);
    assert.deepEqual(await res.json(), { tmdbBaseUrl: 'https://api.themoviedb.org/3', tmdbToken: 'tmdb-token' });
  });
});
