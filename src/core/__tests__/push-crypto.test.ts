import { base64url, encryptPush, fromBase64url } from '../push-crypto';

// The example from RFC 8291, appendix A.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  senderPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  senderPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  receiverPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  header:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

async function rfcSender(): Promise<CryptoKeyPair> {
  const point = fromBase64url(RFC.senderPublic);
  const jwk = { kty: 'EC', crv: 'P-256', x: base64url(point.slice(1, 33)), y: base64url(point.slice(33, 65)) };
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
  return {
    publicKey: await crypto.subtle.importKey('jwk', jwk, algorithm, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: RFC.senderPrivate }, algorithm, true, ['deriveBits']),
  };
}

const keys = { p256dh: fromBase64url(RFC.receiverPublic), auth: fromBase64url(RFC.auth) };

describe('encryptPush', () => {
  it('matches the RFC 8291 example byte for byte', async () => {
    const body = await encryptPush(new TextEncoder().encode(RFC.plaintext), keys, {
      sender: await rfcSender(),
      salt: fromBase64url(RFC.salt),
    });
    const header = fromBase64url(RFC.header);
    expect(base64url(body.slice(0, header.length))).toBe(RFC.header);
    expect(base64url(body.slice(header.length))).toBe(RFC.ciphertext);
  });

  it('uses a fresh key and salt each time', async () => {
    const message = new TextEncoder().encode('{"title":"Today"}');
    const [a, b] = await Promise.all([encryptPush(message, keys), encryptPush(message, keys)]);
    expect(base64url(a)).not.toBe(base64url(b));
    // Header (86 bytes), then the message, the delimiter and a 16-byte tag.
    expect(a.length).toBe(86 + message.length + 1 + 16);
  });

  it('refuses messages that don’t fit in one record', async () => {
    await expect(encryptPush(new Uint8Array(4080), keys)).rejects.toThrow('too long');
  });
});

describe('base64url', () => {
  it('round-trips bytes without padding', () => {
    const bytes = Uint8Array.from([0, 250, 251, 252, 253, 254, 255]);
    expect(base64url(bytes)).toBe('APr7_P3-_w');
    expect(Array.from(fromBase64url('APr7_P3-_w'))).toEqual(Array.from(bytes));
  });
});
