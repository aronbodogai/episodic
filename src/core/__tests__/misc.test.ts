import { buildIcs, subscribeLinks } from '../ics';
import { applyExternalTitles, pickMatch } from '../importing';
import {
  ChunkAssembler,
  chunkMessages,
  decodeMessage,
  encodeMessage,
  fitsExchange,
  pairingCode,
  PROTOCOL,
  PROTOCOL_VERSION,
  type NearbyMessage,
} from '../nearby-protocol';
import { title } from './fixtures';

describe('buildIcs', () => {
  it('writes escaped all-day events with folded lines', () => {
    const ics = buildIcs(
      [{ uid: 'ep-1-3-1', date: '2026-10-04', title: 'Night Ferry, S03E01; premiere', description: 'x'.repeat(200) }],
      new Date(Date.UTC(2026, 9, 4, 9, 12)),
    );
    expect(ics).toContain('DTSTART;VALUE=DATE:20261004');
    expect(ics).toContain('DTEND;VALUE=DATE:20261005');
    expect(ics).toContain('SUMMARY:Night Ferry\\, S03E01\\; premiere');
    expect(ics).toContain('DTSTAMP:20261004T091200Z');
    for (const line of ics.split('\r\n')) expect(line.length).toBeLessThanOrEqual(75);
  });
});

describe('pickMatch', () => {
  const candidates = [
    { tmdbId: 1, title: 'Home', year: 2015, posterPath: null },
    { tmdbId: 2, title: 'Home', year: 2009, posterPath: null },
    { tmdbId: 3, title: 'Home Alone', year: 1990, posterPath: null },
  ];
  it('matches on title and year', () => {
    expect(pickMatch({ title: 'Home', year: 2015 }, candidates).match?.tmdbId).toBe(1);
  });
  it('asks when the title alone is ambiguous', () => {
    const r = pickMatch({ title: 'home', year: null }, candidates);
    expect(r.match).toBeNull();
    expect(r.options).toHaveLength(3);
  });
  it('allows a one-year difference', () => {
    expect(pickMatch({ title: 'Home Alone', year: 1991 }, candidates).match?.tmdbId).toBe(3);
  });
});

describe('applyExternalTitles', () => {
  it('fills gaps without overwriting what is there', () => {
    const local = { titles: [title({ type: 'movie', tmdbId: 9, rating: 3, state: 'planned' })], episodes: [] };
    const incoming = [
      title({ type: 'movie', tmdbId: 9, rating: 5, watchedAt: '2026-08-15', state: 'completed' }),
      title({ type: 'movie', tmdbId: 10, state: 'completed' }),
    ];
    const r = applyExternalTitles(local, incoming, '2026-10-04T10:00:00.000Z');
    const nine = r.library.titles.find((t) => t.tmdbId === 9)!;
    expect(nine.rating).toBe(3);
    expect(nine.watchedAt).toBe('2026-08-15');
    expect(nine.state).toBe('completed');
    expect([r.added, r.updated, r.unchanged]).toEqual([1, 1, 0]);
  });
});

describe('nearby protocol', () => {
  it('gives both devices the same code', () => {
    expect(pairingCode('abc', 'xyz')).toBe(pairingCode('xyz', 'abc'));
    expect(pairingCode('abc', 'xyz')).toMatch(/^\d{4}$/);
  });

  it('reassembles chunks that arrive out of order', () => {
    const text = 'a'.repeat(25_000) + 'end';
    const chunks = chunkMessages('lib', text, 10_000).reverse();
    const assembler = new ChunkAssembler();
    let result: string | null = null;
    for (const c of chunks) {
      const decoded = decodeMessage(encodeMessage(c));
      if (decoded?.t === 'chunk') result = assembler.add(decoded) ?? result;
    }
    expect(result).toBe(text);
  });

  it('rejects malformed messages', () => {
    expect(decodeMessage('nope')).toBeNull();
    expect(decodeMessage(JSON.stringify({ t: 'chunk', id: 'x', i: 3, n: 2, data: '' }))).toBeNull();
    expect(decodeMessage(JSON.stringify({ t: 'hello', p: 'other', v: 1, nonce: 'n', name: 'x' }))).toBeNull();
    expect(decodeMessage(JSON.stringify({ t: 'hello', p: PROTOCOL, v: PROTOCOL_VERSION, name: 'x' }))).toBeNull();
    expect(decodeMessage(JSON.stringify({ t: 'reveal' }))).toBeNull();
  });

  it('lets a hello from another version through, so the screen can say to update', () => {
    expect(decodeMessage(JSON.stringify({ t: 'hello', p: PROTOCOL, v: 1, nonce: 'n', name: 'x' }))).toMatchObject({ v: 1 });
  });

  it('takes in a library only after both people confirmed the code', () => {
    const chunk = chunkMessages('lib', '{}')[0];
    const start = { peerCommit: null, peerNonce: null, localConfirmed: false, peerConfirmed: false };
    const committed = { ...start, peerCommit: 'c' };
    const revealed = { ...committed, peerNonce: 'n' };
    for (const state of [start, committed, revealed, { ...revealed, peerConfirmed: true }, { ...revealed, localConfirmed: true }]) {
      expect(fitsExchange(state, chunk)).toBe(false);
      expect(fitsExchange(state, { t: 'done' })).toBe(false);
    }
    expect(fitsExchange({ ...revealed, localConfirmed: true, peerConfirmed: true }, chunk)).toBe(true);
  });

  it('takes each pairing step once, in order', () => {
    const start = { peerCommit: null, peerNonce: null, localConfirmed: false, peerConfirmed: false };
    const hello: NearbyMessage = { t: 'hello', p: PROTOCOL, v: PROTOCOL_VERSION, commit: 'c', name: 'iPad' };
    expect(fitsExchange(start, hello)).toBe(true);
    expect(fitsExchange(start, { t: 'reveal', nonce: 'n' })).toBe(false);
    expect(fitsExchange(start, { t: 'confirm' })).toBe(false);
    const committed = { ...start, peerCommit: 'c' };
    expect(fitsExchange(committed, hello)).toBe(false);
    expect(fitsExchange(committed, { t: 'reveal', nonce: 'n' })).toBe(true);
    expect(fitsExchange(committed, { t: 'confirm' })).toBe(false);
    const revealed = { ...committed, peerNonce: 'n' };
    expect(fitsExchange(revealed, { t: 'reveal', nonce: 'm' })).toBe(false);
    expect(fitsExchange(revealed, { t: 'confirm' })).toBe(true);
    expect(fitsExchange({ ...revealed, peerConfirmed: true }, { t: 'confirm' })).toBe(false);
    expect(fitsExchange(start, { t: 'error', message: 'x' })).toBe(true);
  });
});

describe('subscribeLinks', () => {
  it('opens each calendar app on its subscribe screen for the feed', () => {
    const links = subscribeLinks('https://calendar.example.com/abc.ics');
    expect(links.apple).toBe('webcal://calendar.example.com/abc.ics');
    expect(links.google).toBe('https://calendar.google.com/calendar/render?cid=webcal%3A%2F%2Fcalendar.example.com%2Fabc.ics');
    expect(links.outlook).toBe('https://outlook.live.com/calendar/0/addfromweb?url=https%3A%2F%2Fcalendar.example.com%2Fabc.ics&name=Episodic');
  });
});
