import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { deliverDue, handlePush, parseSchedule, validEndpoint, type DueReminder, type PushDeps, type Reminder } from '../src/push.ts';
import { fromBase64url, vapidPublicKey } from '../src/vapid.ts';

const NOW = Date.UTC(2026, 9, 6, 9, 0);
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123';

async function vapidKey(): Promise<JsonWebKey> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return crypto.subtle.exportKey('jwk', pair.privateKey);
}

/** An in-memory store with the same behaviour as the D1 one. */
function memoryStore() {
  const subscriptions = new Map<string, string>();
  const reminders = new Map<string, Reminder[]>();
  return {
    subscriptions,
    reminders,
    async replace(subscription: string, endpoint: string, list: Reminder[]) {
      if (list.length === 0) {
        subscriptions.delete(subscription);
        reminders.delete(subscription);
        return;
      }
      subscriptions.set(subscription, endpoint);
      reminders.set(subscription, [...list]);
    },
    async forget(subscription: string) {
      subscriptions.delete(subscription);
      reminders.delete(subscription);
    },
    async due(now: number, limit: number): Promise<DueReminder[]> {
      return [...reminders.entries()]
        .flatMap(([subscription, list]) => list.filter((r) => r.at <= now).map((r) => ({ ...r, subscription, endpoint: subscriptions.get(subscription)! })))
        .sort((a, b) => a.at - b.at)
        .slice(0, limit);
    },
    async delivered(subscription: string, at: number) {
      reminders.set(subscription, (reminders.get(subscription) ?? []).filter((r) => r.at !== at));
    },
    async prune(before: number) {
      for (const [subscription, list] of reminders) {
        const kept = list.filter((r) => r.at >= before);
        if (kept.length === 0) {
          reminders.delete(subscription);
          subscriptions.delete(subscription);
        } else reminders.set(subscription, kept);
      }
    },
  };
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
  it('stores a schedule under a hash of the endpoint, and an empty one forgets the browser', async () => {
    const { env, store } = await fakeEnv();
    const res = await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW + 60_000, payload: 'YWJj' }] }), env, NOW);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { scheduled: 1 });
    const [id] = store.subscriptions.keys();
    assert.match(id, /^[0-9a-f]{64}$/);
    assert.equal(store.subscriptions.get(id), ENDPOINT);

    await handlePush(put({ endpoint: ENDPOINT, reminders: [] }), env, NOW);
    assert.equal(store.subscriptions.size, 0);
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

  it('drops reminders that are more than 12 hours late', async () => {
    const { env, store, sent } = await fakeEnv();
    await handlePush(put({ endpoint: ENDPOINT, reminders: [{ at: NOW, payload: 'AQID' }] }), env, NOW);
    await deliverDue(env, NOW + 13 * 60 * 60 * 1000);
    assert.equal(sent.length, 0);
    assert.equal(store.subscriptions.size, 0);
  });
});
