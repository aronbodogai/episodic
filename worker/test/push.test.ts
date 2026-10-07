import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { deliverDue, handlePush, parseSchedule, SENDS_PER_RUN, validEndpoint, type PushDeps } from '../src/push.ts';
import { fromBase64url, vapidPublicKey } from '../src/vapid.ts';

import { memoryStore } from './memory-store.ts';

const NOW = Date.UTC(2026, 9, 6, 9, 0);
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123';

async function vapidKey(): Promise<JsonWebKey> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return crypto.subtle.exportKey('jwk', pair.privateKey);
}

async function fakeEnv(respond: (url: string, init: RequestInit) => Response = () => new Response(null, { status: 201 })) {
  const sent: { url: string; init: RequestInit }[] = [];
  const store = memoryStore();
  const env: PushDeps = {
    STORE: store,
    VAPID_PRIVATE_KEY: JSON.stringify(await vapidKey()),
    VAPID_SUBJECT: 'mailto:test@example.com',
    PUSH_LIMITER: { limit: async () => ({ success: true }) },
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return respond(url, init);
    }) as unknown as typeof fetch,
  };
  return { env, store, sent };
}

const put = (body: unknown) => new Request('https://push.test/schedule', { method: 'PUT', body: JSON.stringify(body) });

describe('validEndpoint', () => {
  it('accepts the push services of supported browsers', () => {
    for (const url of [
      ENDPOINT,
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QAbc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      assert.equal(validEndpoint(url), true, url);
    }
  });

  it('refuses anything else, so the server never pushes elsewhere', () => {
    for (const url of ['http://fcm.googleapis.com/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x', 'not a url', 42]) {
      assert.equal(validEndpoint(url), false, String(url));
    }
  });
});

describe('parseSchedule', () => {
  it('keeps one reminder per time', () => {
    const parsed = parseSchedule({ endpoint: ENDPOINT, reminders: [{ at: NOW + 1000, payload: 'a' }, { at: NOW + 1000, payload: 'b' }] }, NOW);
    assert.deepEqual(parsed?.reminders, [{ at: NOW + 1000, payload: 'b' }]);
  });

  it('refuses times far in the past or future, payloads that aren’t base64url, and too many reminders', () => {
    const day = 24 * 60 * 60 * 1000;
    assert.equal(parseSchedule({ endpoint: ENDPOINT, reminders: [{ at: NOW - day, payload: 'a' }] }, NOW), null);
    assert.equal(parseSchedule({ endpoint: ENDPOINT, reminders: [{ at: NOW + 80 * day, payload: 'a' }] }, NOW), null);
    assert.equal(parseSchedule({ endpoint: ENDPOINT, reminders: [{ at: NOW, payload: 'not base64!' }] }, NOW), null);
    const many = Array.from({ length: 65 }, (_, i) => ({ at: NOW + i, payload: 'a' }));
    assert.equal(parseSchedule({ endpoint: ENDPOINT, reminders: many }, NOW), null);
  });
});

describe('handlePush', () => {
  it('stores a schedule under a hash of the endpoint, and an empty one lets the browser go', async () => {
    const { env, store } = await fakeEnv();
    const res = await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW + 60_000, payload: 'YWJj' }] }), env, NOW);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { scheduled: 1 });
    const [id] = store.subscriptions.keys();
    assert.match(id, /^[0-9a-f]{64}$/);
    assert.equal(store.subscriptions.get(id), ENDPOINT);

    await handlePush(put({ endpoint: ENDPOINT, reminders: [] }), env, NOW);
    assert.equal(store.reminders.get(id)?.length, 0);
    await deliverDue(env, NOW);
    assert.equal(store.subscriptions.size, 0);
  });

  it('keeps queued alerts when the browser replaces its reminders', async () => {
    const { env, store } = await fakeEnv();
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW + 60_000, payload: 'YWJj' }] }), env, NOW);
    const [id] = store.subscriptions.keys();
    await store.enqueue(id, ENDPOINT, [{ at: NOW, payload: 'YWxlcnQ' }]);
    await handlePush(put({ endpoint: ENDPOINT, reminders: [] }), env, NOW);
    assert.deepEqual(store.reminders.get(id)?.map((r) => r.kind), ['alert']);
  });

  it('rejects invalid schedules and rate-limited callers', async () => {
    const { env } = await fakeEnv();
    assert.equal((await handlePush(put({ endpoint: 'https://example.com/x', reminders: [] }), env, NOW)).status, 400);
    env.PUSH_LIMITER = { limit: async () => ({ success: false }) };
    assert.equal((await handlePush(put({ endpoint: ENDPOINT, reminders: [] }), env, NOW)).status, 429);
  });

  it('serves the public key that matches the private one', async () => {
    const { env } = await fakeEnv();
    const res = await handlePush(new Request('https://push.test/key'), env, NOW);
    const { publicKey } = (await res.json()) as { publicKey: string };
    assert.equal(publicKey, vapidPublicKey(JSON.parse(env.VAPID_PRIVATE_KEY)));
    assert.equal(fromBase64url(publicKey).length, 65);
  });
});

describe('deliverDue', () => {
  it('sends due reminders with a valid VAPID signature and the aes128gcm body, then removes them', async () => {
    const { env, store, sent } = await fakeEnv();
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW - 60_000, payload: 'AQID' }, { at: NOW + 3_600_000, payload: 'BAUG' }] }), env, NOW);

    const result = await deliverDue(env, NOW);
    assert.deepEqual(result, { sent: 1, dropped: 0, retry: 0 });
    assert.equal(sent.length, 1);
    const { url, init } = sent[0];
    assert.equal(url, ENDPOINT);
    const headers = init.headers as Record<string, string>;
    assert.equal(headers['Content-Encoding'], 'aes128gcm');
    assert.equal(headers.TTL, '43200');
    assert.deepEqual(Array.from(init.body as Uint8Array), [1, 2, 3]);

    // The JWT is signed by the key behind `k`, for the push service's origin.
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(headers.Authorization);
    assert.ok(match);
    const [, header, claims, signature, k] = match;
    const publicKey = await crypto.subtle.importKey('raw', fromBase64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      fromBase64url(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    assert.equal(valid, true);
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(claims)));
    assert.equal(payload.aud, 'https://fcm.googleapis.com');
    assert.equal(payload.sub, 'mailto:test@example.com');

    const [id] = store.reminders.keys();
    assert.deepEqual(store.reminders.get(id)?.map((r) => r.at), [NOW + 3_600_000]);
  });

  it('forgets browsers that unsubscribed and keeps reminders the push service couldn’t take yet', async () => {
    let status = 410;
    const { env, store } = await fakeEnv(() => new Response(null, { status }));
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW, payload: 'AQID' }] }), env, NOW);
    assert.deepEqual(await deliverDue(env, NOW), { sent: 0, dropped: 1, retry: 0 });
    assert.equal(store.subscriptions.size, 0);

    status = 503;
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW, payload: 'AQID' }] }), env, NOW);
    assert.deepEqual(await deliverDue(env, NOW), { sent: 0, dropped: 0, retry: 1 });
    assert.equal(store.subscriptions.size, 1);
  });

  it(`sends at most ${SENDS_PER_RUN} per run and leaves the rest for the next one`, async () => {
    const { env, store, sent } = await fakeEnv();
    const many = Array.from({ length: 45 }, (_, i) => ({ at: NOW - 1000 + i, payload: 'AQID' }));
    await handlePush(put({ endpoint: ENDPOINT, reminders: many }), env, NOW);
    await deliverDue(env, NOW);
    assert.equal(sent.length, SENDS_PER_RUN);
    const [id] = store.subscriptions.keys();
    assert.equal(store.reminders.get(id)?.length, 45 - SENDS_PER_RUN);
  });

  it('tells Supabase when a browser is gone, so it stops getting alerts', async () => {
    const { env } = await fakeEnv(() => new Response(null, { status: 410 }));
    const forgotten: string[] = [];
    env.forgetTarget = async (endpoint) => {
      forgotten.push(endpoint);
    };
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW, payload: 'AQID' }] }), env, NOW);
    await deliverDue(env, NOW);
    assert.deepEqual(forgotten, [ENDPOINT]);
  });

  it('drops reminders that are more than 12 hours late', async () => {
    const { env, store, sent } = await fakeEnv();
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW, payload: 'AQID' }] }), env, NOW);
    await deliverDue(env, NOW + 13 * 60 * 60 * 1000);
    assert.equal(sent.length, 0);
    assert.equal(store.subscriptions.size, 0);
  });
});
