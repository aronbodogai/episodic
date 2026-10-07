/**
 * Web Push message encryption (RFC 8291 with the aes128gcm content coding of RFC 8188).
 *
 * The web app encrypts each reminder for its own push subscription before uploading it,
 * so the push server only stores ciphertext and delivery times: it can't read which shows
 * a reminder is about. The browser decrypts the message when the push arrives.
 */

const RECORD_SIZE = 4096;

export interface PushKeys {
  /** The subscription's P-256 public key, uncompressed (65 bytes). */
  p256dh: Uint8Array;
  /** The subscription's authentication secret (16 bytes). */
  auth: Uint8Array;
}

export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource));
}

/** HKDF with SHA-256, for outputs of up to 32 bytes. */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

/**
 * Encrypts `plaintext` so only the subscription's browser can read it. `sender` and `salt` are
 * generated fresh unless given, which tests use to reproduce the RFC's example.
 */
export async function encryptPush(
  plaintext: Uint8Array,
  keys: PushKeys,
  options: { sender?: CryptoKeyPair; salt?: Uint8Array } = {},
): Promise<Uint8Array> {
  if (plaintext.length + 17 > RECORD_SIZE) throw new Error('Push message is too long');
  const sender =
    options.sender ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const senderPublic = new Uint8Array((await crypto.subtle.exportKey('raw', sender.publicKey)) as ArrayBuffer);
  const receiver = await crypto.subtle.importKey('raw', keys.p256dh as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  // The push server compiles this with Cloudflare's types, which spell the algorithm differently; the runtime is the same.
  const ecdh = { name: 'ECDH', public: receiver } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0];
  const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh, sender.privateKey, 256));

  const ikm = await hkdf(keys.auth, shared, concat(text('WebPush: info\0'), keys.p256dh, senderPublic), 32);
  const cek = await hkdf(salt, ikm, text('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, text('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', cek as BufferSource, 'AES-GCM', false, ['encrypt']);
  // One record: the message, then the 0x02 delimiter that marks the last record.
  const record = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, key, record as BufferSource));

  const header = new Uint8Array(21 + senderPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = senderPublic.length;
  header.set(senderPublic, 21);
  return concat(header, ciphertext);
}
