import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { handle, type Deps } from '../src/index.ts';

const noLater = () => assert.fail('no work should be left for later');

function fakeEnv(overrides: { allow?: boolean } = {}) {
  const env: Deps = {
    SLACK_WEBHOOK_URL: 'https://hooks.slack.test/services/T/B/hook-secret',
    TMDB_BASE_URL: 'https://api.themoviedb.org/3',
    TMDB_READ_TOKEN: 'tmdb-token',
    TURNSTILE_SECRET: 'captcha-secret',
    TURNSTILE_HOSTNAME: 'app.episodic.example',
    FEEDBACK_LIMITER: { limit: async () => ({ success: overrides.allow ?? true }) },
    APPLE_CLIENT_ID: 'com.aroncreates.episodic',
    APPLE_TEAM_ID: '',
    APPLE_KEY_ID: '',
    APPLE_LIMITER: { limit: async () => ({ success: true }) },
    REPOSITORY: 'aronbodogai/episodic',
  };
  return { env };
}

const HUMAN = { success: true, hostname: 'app.episodic.example', action: 'feedback' };

/** A fetch that answers the CAPTCHA check with `verdict` and leaves the rest to `slack`. */
const withCaptcha =
  (slack: (url: string, init: RequestInit) => Promise<Response>, verdict: object = HUMAN) =>
  (url: string, init: RequestInit) =>
    url.startsWith('https://challenges.cloudflare.com/') ? Promise.resolve(Response.json(verdict)) : slack(url, init);

function post(body: object): Request {
  return new Request('https://api.episodic.example/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
    body: JSON.stringify({ token: 'captcha-token', ...body }),
  });
}

afterEach(() => mock.restoreAll());

describe('POST /feedback', () => {
  it('posts to Slack and returns the report id', async () => {
    const calls: { url: string; body: { text: string; blocks: { text: { text: string } }[] } }[] = [];
    const slack = async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('ok');
    };
    mock.method(globalThis, 'fetch', withCaptcha(slack));
    const { env } = fakeEnv();

    const res = await handle(
      post({
        type: 'bug',
        text: 'Season 3 shows 0/8',
        about: 'Severance (tv/95396)',
      }),
      env,
      noLater,
    );

    assert.equal(res.status, 201);
    const { id } = (await res.json()) as { id: string };
    assert.match(id, /^[2-9A-Z]{12}$/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, env.SLACK_WEBHOOK_URL);
    assert.equal(calls[0].body.text, `[Bug] Season 3 shows 0/8 (${id})`);
    const facts = calls[0].body.blocks.at(-1)!.text.text;
    assert.match(facts, /About: Severance \(tv\/95396\)/);
  });

  it('answers 429 when the rate limit is hit', async () => {
    const res = await handle(post({ type: 'bug', text: 'Season 3 shows 0/8' }), fakeEnv({ allow: false }).env, noLater);
    assert.equal(res.status, 429);
  });

  it('refuses a report without a good CAPTCHA token, and posts nothing', async () => {
    mock.method(console, 'log', () => {});
    const report = { type: 'bug', text: 'Season 3 shows 0/8' };
    const slack = mock.fn(async () => new Response('ok'));
    for (const token of [undefined, null, '', 7, 'x'.repeat(2049)]) {
      mock.method(globalThis, 'fetch', slack);
      assert.equal((await handle(post({ ...report, token }), fakeEnv().env, noLater)).status, 403);
    }
    for (const verdict of [
      { success: false, 'error-codes': ['invalid-input-response'] },
      { success: false, 'error-codes': ['timeout-or-duplicate'] },
      { ...HUMAN, hostname: 'elsewhere.example' },
      { ...HUMAN, action: 'login' },
      { ...HUMAN, hostname: undefined },
    ]) {
      mock.method(globalThis, 'fetch', withCaptcha(slack, verdict));
      assert.equal((await handle(post(report), fakeEnv().env, noLater)).status, 403);
    }
    // Our secret is wrong: that isn't the sender's fault, and still nothing goes through.
    mock.method(globalThis, 'fetch', withCaptcha(slack, { success: false, 'error-codes': ['invalid-input-secret'] }));
    assert.equal((await handle(post(report), fakeEnv().env, noLater)).status, 502);
    assert.equal(slack.mock.callCount(), 0);
  });

  it('refuses bodies over the size limit without reading them', async () => {
    const res = await handle(post({ type: 'bug', text: 'x'.repeat(3_000_000) }), fakeEnv().env, noLater);
    assert.equal(res.status, 413);
  });

  it('answers 502 when Slack refuses or is unreachable, without logging the webhook', async () => {
    const logged: string[] = [];
    mock.method(console, 'log', (line: string) => void logged.push(line));
    const { env } = fakeEnv();
    for (const answer of [
      async () => new Response('no_service', { status: 404 }),
      async () => Promise.reject(new TypeError(`fetch failed: ${env.SLACK_WEBHOOK_URL}`)),
    ]) {
      mock.method(globalThis, 'fetch', withCaptcha(answer));
      const res = await handle(post({ type: 'idea', text: 'Widgets please' }), env, noLater);
      assert.equal(res.status, 502);
      assert.doesNotMatch(await res.text(), /hook-secret/);
    }
    assert.equal(logged.length, 2);
    assert.doesNotMatch(logged.join(), /hook-secret/);
  });
});

describe('other routes', () => {
  it('has no way to read a report back', async () => {
    const res = await handle(new Request('https://api.episodic.example/feedback/K7Q2M9XDPA4T'), fakeEnv().env, noLater);
    assert.equal(res.status, 404);
  });

  it('serves remote config', async () => {
    const res = await handle(new Request('https://api.episodic.example/config'), fakeEnv().env, noLater);
    assert.deepEqual(await res.json(), { tmdbBaseUrl: 'https://api.themoviedb.org/3', tmdbToken: 'tmdb-token' });
  });
});
