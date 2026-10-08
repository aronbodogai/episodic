import assert from 'node:assert/strict';
import { afterEach, before, describe, it, mock } from 'node:test';

import { appleClientSecret } from '../src/apple.ts';
import { fromBase64url } from '../src/vapid.ts';
import { handle, type Deps } from '../src/index.ts';

let publicKey: CryptoKey;
let privatePem: string;

before(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  publicKey = pair.publicKey;
  const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  const base64 = btoa(String.fromCharCode(...der));
  // Like a .p8 file from Apple: 64-character lines between the PEM markers.
  privatePem = `-----BEGIN PRIVATE KEY-----\n${base64.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
});

afterEach(() => mock.restoreAll());

const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64url(part)));

function fakeEnv(overrides: { allow?: boolean; privateKey?: string | null } = {}): Deps {
  return {
    GITHUB_API_URL: 'https://api.github.com',
    GITHUB_REPO: 'me/feedback',
    GITHUB_TOKEN: 'gh-token',
    REPORT_SECRET: 'report-secret',
    TMDB_BASE_URL: 'https://api.themoviedb.org/3',
    TMDB_READ_TOKEN: 'tmdb-token',
    FEEDBACK_LIMITER: { limit: async () => ({ success: true }) },
    SCREENSHOTS: { put: async () => null, get: async () => null },
    APPLE_CLIENT_ID: 'com.aroncreates.episodic',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_KEY_ID: 'KEY1234567',
    APPLE_PRIVATE_KEY: overrides.privateKey === null ? undefined : (overrides.privateKey ?? privatePem),
    APPLE_LIMITER: { limit: async () => ({ success: overrides.allow ?? true }) },
  };
}

function revoke(body: unknown): Request {
  return new Request('https://api.episodic.example/apple/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Answers Apple's token and revoke endpoints in turn, recording each form. */
function fakeApple(responses: Response[]) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, form: new URLSearchParams(init.body as URLSearchParams) });
    return responses.shift() ?? new Response('unexpected', { status: 500 });
  });
  return calls;
}

describe('appleClientSecret', () => {
  it('signs the claims Apple asks for with the key from the .p8 file', async () => {
    const now = Date.UTC(2026, 9, 8, 12, 0, 0);
    const secret = await appleClientSecret(
      { clientId: 'com.aroncreates.episodic', teamId: 'TEAM123456', keyId: 'KEY1234567', privateKey: privatePem },
      now,
    );
    const [header, claims, signature] = secret.split('.');

    assert.deepEqual(decode(header), { alg: 'ES256', kid: 'KEY1234567' });
    assert.deepEqual(decode(claims), {
      iss: 'TEAM123456',
      iat: now / 1000,
      exp: now / 1000 + 300,
      aud: 'https://appleid.apple.com',
      sub: 'com.aroncreates.episodic',
    });
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      fromBase64url(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    assert.equal(valid, true);
  });
});

describe('POST /apple/revoke', () => {
  it('swaps the code for a refresh token and revokes it', async () => {
    const calls = fakeApple([
      new Response(JSON.stringify({ access_token: 'a1', token_type: 'Bearer', expires_in: 3600, refresh_token: 'r1', id_token: 'i1' })),
      new Response(null, { status: 200 }),
    ]);

    const res = await handle(revoke({ code: 'c1.0.abcd.code' }), fakeEnv());

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { revoked: true });
    assert.equal(calls.length, 2);

    const [token, revoked] = calls;
    assert.equal(token.url, 'https://appleid.apple.com/auth/token');
    assert.equal(token.form.get('client_id'), 'com.aroncreates.episodic');
    assert.equal(token.form.get('code'), 'c1.0.abcd.code');
    assert.equal(token.form.get('grant_type'), 'authorization_code');
    assert.equal(token.form.has('redirect_uri'), false);
    assert.equal(decode(token.form.get('client_secret')!.split('.')[1]).sub, 'com.aroncreates.episodic');

    assert.equal(revoked.url, 'https://appleid.apple.com/auth/revoke');
    assert.equal(revoked.form.get('client_id'), 'com.aroncreates.episodic');
    assert.equal(revoked.form.get('client_secret'), token.form.get('client_secret'));
    assert.equal(revoked.form.get('token'), 'r1');
    assert.equal(revoked.form.get('token_type_hint'), 'refresh_token');
  });

  it('answers 400 without revoking when Apple rejects the code', async () => {
    const calls = fakeApple([new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })]);
    const res = await handle(revoke({ code: 'expired' }), fakeEnv());
    assert.equal(res.status, 400);
    assert.equal(calls.length, 1);
  });

  it('answers 502 when Apple refuses to revoke', async () => {
    fakeApple([
      new Response(JSON.stringify({ refresh_token: 'r1' })),
      new Response(JSON.stringify({ error: 'invalid_client' }), { status: 400 }),
    ]);
    const res = await handle(revoke({ code: 'c1' }), fakeEnv());
    assert.equal(res.status, 502);
  });

  it('answers 503 without calling Apple until the key is set', async () => {
    const calls = fakeApple([]);
    const res = await handle(revoke({ code: 'c1' }), fakeEnv({ privateKey: null }));
    assert.equal(res.status, 503);
    assert.equal(calls.length, 0);
  });

  it('answers 429 when the rate limit is hit', async () => {
    const res = await handle(revoke({ code: 'c1' }), fakeEnv({ allow: false }));
    assert.equal(res.status, 429);
  });

  it('refuses a body without a code', async () => {
    const calls = fakeApple([]);
    assert.equal((await handle(revoke({}), fakeEnv())).status, 400);
    assert.equal((await handle(revoke({ code: '' }), fakeEnv())).status, 400);
    assert.equal((await handle(revoke('not json'), fakeEnv())).status, 400);
    assert.equal(calls.length, 0);
  });
});
