/**
 * Messages exchanged during nearby sync. The transport only carries text,
 * so the library travels as a backup file split into chunks.
 *
 * Flow: both sides send `hello` with a commitment to a random nonce (its SHA-256), and the
 * nonce itself only once the other side's commitment has arrived. Both screens show a 4-digit
 * code made from the two nonces, both people confirm, then each side sends its library and
 * merges. Committing first means a device in the middle can't choose its nonces so that the
 * codes on two real devices match.
 */

export const PROTOCOL = 'episodic-nearby';
export const PROTOCOL_VERSION = 2;
export const CHUNK_SIZE = 12_000;

export type NearbyMessage =
  | { t: 'hello'; p: typeof PROTOCOL; v: number; commit: string; name: string }
  | { t: 'reveal'; nonce: string }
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
      // Other versions get through as they are, so the screen can say to update.
      return r.p === PROTOCOL &&
        typeof r.v === 'number' &&
        typeof r.name === 'string' &&
        (r.v !== PROTOCOL_VERSION || typeof r.commit === 'string')
        ? (r as NearbyMessage)
        : null;
    case 'reveal':
      return typeof r.nonce === 'string' ? (r as NearbyMessage) : null;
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

/** What `hello` commits to. The screen sends its SHA-256, in hex. */
export function commitmentText(nonce: string): string {
  return `${PROTOCOL}|${nonce}`;
}

/** What one side has seen of the other so far. */
export interface ExchangeState {
  /** From the other side's `hello`. */
  peerCommit: string | null;
  /** From its `reveal`, set before the commitment is checked. */
  peerNonce: string | null;
  localConfirmed: boolean;
  peerConfirmed: boolean;
}

/**
 * Whether a message from the other device fits the steps so far. A library is only taken in
 * once both people have confirmed the code, so a device that skips the code gets nothing in.
 */
export function fitsExchange(x: ExchangeState, m: NearbyMessage): boolean {
  switch (m.t) {
    case 'hello':
      return x.peerCommit === null;
    case 'reveal':
      return x.peerCommit !== null && x.peerNonce === null;
    case 'confirm':
      return x.peerNonce !== null && !x.peerConfirmed;
    case 'chunk':
    case 'done':
      return x.localConfirmed && x.peerConfirmed;
    case 'error':
      return true;
  }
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
