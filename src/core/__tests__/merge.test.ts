import { mergeLibraries, replaceLibrary } from '../merge';
import { title, watched } from './fixtures';

describe('mergeLibraries', () => {
  it('combines watched episodes from both sides', () => {
    const a = { titles: [title()], episodes: [watched(1, 1), watched(1, 2)] };
    const b = { titles: [title()], episodes: [watched(1, 2), watched(1, 3)] };
    const result = mergeLibraries(a, b);
    expect(result.library.episodes.map((e) => e.episode).sort()).toEqual([1, 2, 3]);
    expect(result.received.episodes.added).toBe(1);
    expect(result.sent.episodes.added).toBe(1);
  });

  it('lets a newer unwatch win over an older watch', () => {
    const a = { titles: [], episodes: [watched(1, 1)] };
    const b = {
      titles: [],
      episodes: [watched(1, 1, { deleted: true, updatedAt: '2026-02-01T00:00:00.000Z' })],
    };
    const result = mergeLibraries(a, b);
    expect(result.library.episodes).toHaveLength(1);
    expect(result.library.episodes[0].deleted).toBe(true);
    expect(result.received.episodes.removed).toBe(1);
    expect(result.conflicts).toBe(1);
  });

  it('keeps the tombstone when an old device still has the episode watched', () => {
    const tombstone = watched(1, 1, { deleted: true, updatedAt: '2026-03-01T00:00:00.000Z' });
    const stale = watched(1, 1, { updatedAt: '2026-01-01T00:00:00.000Z' });
    const result = mergeLibraries({ titles: [], episodes: [tombstone] }, { titles: [], episodes: [stale] });
    expect(result.library.episodes[0].deleted).toBe(true);
    expect(result.received.episodes).toEqual({ added: 0, updated: 0, removed: 0 });
  });

  it('takes the newest title state', () => {
    const a = { titles: [title({ state: 'watching', updatedAt: '2026-01-05T00:00:00.000Z' })], episodes: [] };
    const b = { titles: [title({ state: 'dropped', updatedAt: '2026-01-06T00:00:00.000Z' })], episodes: [] };
    expect(mergeLibraries(a, b).library.titles[0].state).toBe('dropped');
    expect(mergeLibraries(b, a).library.titles[0].state).toBe('dropped');
  });

  it('reaches the same result on both devices when timestamps tie', () => {
    const a = { titles: [title({ state: 'watching' })], episodes: [] };
    const b = { titles: [title({ state: 'completed' })], episodes: [] };
    expect(mergeLibraries(a, b).library.titles[0].state).toBe(mergeLibraries(b, a).library.titles[0].state);
  });
});

describe('replaceLibrary', () => {
  it('turns titles missing from the import into tombstones', () => {
    const local = { titles: [title({ tmdbId: 1 }), title({ tmdbId: 2 })], episodes: [watched(1, 1)] };
    const incoming = { titles: [title({ tmdbId: 2 })], episodes: [] };
    const now = '2026-10-04T10:00:00.000Z';
    const result = replaceLibrary(local, incoming, now);
    const one = result.titles.find((t) => t.tmdbId === 1)!;
    expect(one.deleted).toBe(true);
    expect(one.updatedAt).toBe(now);
    expect(result.episodes[0].deleted).toBe(true);
  });
});
