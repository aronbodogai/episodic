/**
 * Messages exchanged during nearby sync. The transport only carries text,
 * so the library travels as a backup file split into chunks.
 *
 * Flow: both sides send `hello` with a random nonce, both screens show the same
 * 4-digit code, both people confirm, then each side sends its library and merges.
 */

export const PROTOCOL = 'episodic-nearby';
export const PROTOCOL_VERSION = 1;
export const CHUNK_SIZE = 12_000;

export type NearbyMessage =
  | { t: 'hello'; p: typeof PROTOCOL; v: number; nonce: string; name: string }
  | { t: 'confirm' }
  | { t: 'chunk'; id: string; i: number; n: number; data: string }
  | { t: 'done' }
  | { t: 'error'; message: string };

export function encodeMessage(m: NearbyMessage): string {
  return JSON.stringify(m);
}

export function decodeMessage(text: string): NearbyMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const r = m as Record<string, unknown>;
  switch (r.t) {
    case 'hello':
      return r.p === PROTOCOL && typeof r.v === 'number' && typeof r.nonce === 'string' && typeof r.name === 'string'
        ? (r as NearbyMessage)
        : null;
    case 'confirm':
    case 'done':
      return r as NearbyMessage;
    case 'chunk':
      return typeof r.id === 'string' &&
        Number.isInteger(r.i) &&
        Number.isInteger(r.n) &&
        (r.n as number) > 0 &&
        (r.i as number) >= 0 &&
        (r.i as number) < (r.n as number) &&
        typeof r.data === 'string'
        ? (r as NearbyMessage)
        : null;
    case 'error':
      return typeof r.message === 'string' ? (r as NearbyMessage) : null;
    default:
      return null;
  }
}

/** FNV-1a, 32 bit. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The code both screens show. It confirms the two people connected the devices they meant to;
 * it is not an encryption key.
 */
export function pairingCode(nonceA: string, nonceB: string): string {
  const [a, b] = [nonceA, nonceB].sort();
  return String(fnv1a(`${PROTOCOL}|${a}|${b}`) % 10_000).padStart(4, '0');
}

export function chunkMessages(id: string, text: string, size = CHUNK_SIZE): NearbyMessage[] {
  const n = Math.max(1, Math.ceil(text.length / size));
  return Array.from({ length: n }, (_, i) => ({ t: 'chunk' as const, id, i, n, data: text.slice(i * size, (i + 1) * size) }));
}

/** Collects chunks, in any order, and returns the full text once every part has arrived. */
export class ChunkAssembler {
  private parts = new Map<string, string[]>();
  private counts = new Map<string, number>();

  add(m: Extract<NearbyMessage, { t: 'chunk' }>): string | null {
    let parts = this.parts.get(m.id);
    if (!parts) {
      parts = new Array<string>(m.n);
      this.parts.set(m.id, parts);
      this.counts.set(m.id, 0);
    }
    if (parts.length !== m.n) return null;
    if (parts[m.i] === undefined) {
      parts[m.i] = m.data;
      this.counts.set(m.id, (this.counts.get(m.id) ?? 0) + 1);
    }
    if (this.counts.get(m.id) === m.n) {
      this.parts.delete(m.id);
      this.counts.delete(m.id);
      return parts.join('');
    }
    return null;
  }
}
