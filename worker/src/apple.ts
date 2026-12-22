import { base64url } from './vapid.ts';

/**
 * Sign in with Apple token revocation. Apple requires apps to revoke a person's tokens when they
 * delete their account, which also takes the app off their Apple ID. Supabase never receives
 * those tokens, so right before deleting, the app has the person sign in with Apple once more and
 * sends the fresh authorization code here. This swaps the code for a refresh token and revokes it.
 * Nothing is stored: the code works once and expires after five minutes.
 *
 * Both requests to Apple carry a client secret: a short-lived JWT signed with the Sign in with
 * Apple key (the .p8 file from the Apple Developer account), which never leaves this server.
 */

const APPLE_ID = 'https://appleid.apple.com';

export interface AppleConfig {
  /** The app's bundle ID, which native sign-ins use as their client ID. */
  clientId: string;
  teamId: string;
  keyId: string;
  /** The .p8 file's contents: a PKCS #8 private key in PEM. */
  privateKey: string;
}

/** Apple's error code (`invalid_grant`, `invalid_client`…) and status when a step fails. */
export type RevokeResult = { ok: true } | { ok: false; step: 'token' | 'revoke'; status: number; error: string | null };

const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

function pemBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

/** The client secret Apple expects, valid for 5 minutes (Apple allows up to six months). */
export async function appleClientSecret(config: AppleConfig, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  const header = encode({ alg: 'ES256', kid: config.keyId });
  const claims = encode({ iss: config.teamId, iat, exp: iat + 5 * 60, aud: APPLE_ID, sub: config.clientId });
  const key = await crypto.subtle.importKey('pkcs8', pemBytes(config.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${header}.${claims}`));
  return `${header}.${claims}.${base64url(new Uint8Array(signature))}`;
}

async function appleError(res: Response): Promise<string | null> {
  try {
    const { error } = (await res.json()) as { error?: unknown };
    return typeof error === 'string' ? error : null;
  } catch {
    return null;
  }
}

/** Swaps an authorization code from the app for a refresh token, and revokes that. */
export async function revokeWithCode(code: string, config: AppleConfig, now = Date.now()): Promise<RevokeResult> {
  const secret = await appleClientSecret(config, now);
  const tokenRes = await fetch(`${APPLE_ID}/auth/token`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    // No redirect_uri: native sign-in requests don't send one.
    body: new URLSearchParams({ client_id: config.clientId, client_secret: secret, code, grant_type: 'authorization_code' }),
  });
  if (!tokenRes.ok) return { ok: false, step: 'token', status: tokenRes.status, error: await appleError(tokenRes) };
  const { refresh_token: refreshToken } = (await tokenRes.json()) as { refresh_token?: unknown };
  if (typeof refreshToken !== 'string') return { ok: false, step: 'token', status: tokenRes.status, error: 'no_refresh_token' };

  const revokeRes = await fetch(`${APPLE_ID}/auth/revoke`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ client_id: config.clientId, client_secret: secret, token: refreshToken, token_type_hint: 'refresh_token' }),
  });
  if (!revokeRes.ok) return { ok: false, step: 'revoke', status: revokeRes.status, error: await appleError(revokeRes) };
  return { ok: true };
}
