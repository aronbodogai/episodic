/**
 * VAPID (RFC 8292): signs each push so the browser's push service knows it comes from the
 * server the subscription was made for. The key pair is a P-256 JWK in the VAPID_PRIVATE_KEY
 * secret; the public half is derived from it.
 */

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/** The uncompressed public key browsers subscribe with, base64url. */
export function vapidPublicKey(privateJwk: JsonWebKey): string {
  const x = fromBase64url(privateJwk.x ?? '');
  const y = fromBase64url(privateJwk.y ?? '');
  const point = new Uint8Array(65);
  point[0] = 4;
  point.set(x, 1);
  point.set(y, 33);
  return base64url(point);
}

/** The Authorization header for pushes to `endpoint`'s push service, valid for 12 hours. */
export async function vapidAuthorization(endpoint: string, privateJwk: JsonWebKey, subject: string, now = Date.now()): Promise<string> {
  const header = encode({ typ: 'JWT', alg: 'ES256' });
  const claims = encode({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: subject });
  const key = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${base64url(new Uint8Array(signature))}, k=${vapidPublicKey(privateJwk)}`;
}

export { base64url, fromBase64url };
