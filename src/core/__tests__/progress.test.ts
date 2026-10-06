import { episodesUpTo, seKey, seasonProgress, showProgress } from '../progress';
import { ep } from './fixtures';

const episodes = [
  ep(0, 1, '2024-12-24'),
  ep(1, 1, '2025-03-02'),
  ep(1, 2, '2025-03-09'),
  ep(1, 3, '2025-03-16'),
  ep(2, 1, '2026-10-04'),
  ep(2, 2, '2026-10-11'),
];

describe('showProgress', () => {
  it('starts at the first episode when nothing is watched', () => {
    const p = showProgress(episodes, new Set(), '2026-10-01');
    expect(p.next).toMatchObject({ season: 1, episode: 1 });
    expect(p.remainingInSeason).toBe(3);
    expect(p.upcoming).toMatchObject({ season: 2, episode: 1 });
  });

  it('continues after the last watched episode and ignores specials', () => {
    const p = showProgress(episodes, new Set([seKey(1, 2)]), '2026-10-04');
    expect(p.next).toMatchObject({ season: 1, episode: 3 });
    expect(p.toCatchUp).toBe(2);
    expect(p.airedCount).toBe(4);
    expect(p.watchedCount).toBe(1);
  });

  it('has nothing next when caught up', () => {
    const all = new Set([seKey(1, 1), seKey(1, 2), seKey(1, 3)]);
    const p = showProgress(episodes, all, '2026-10-01');
    expect(p.next).toBeNull();
    expect(p.upcoming).toMatchObject({ season: 2, episode: 1 });
  });

  it('treats episodes without a date as unaired', () => {
    const p = showProgress([ep(1, 1, null)], new Set(), '2026-10-01');
    expect(p.next).toBeNull();
    expect(p.upcoming).toBeNull();
  });
});

describe('seasonProgress', () => {
  it('lists specials last', () => {
    const seasons = seasonProgress(episodes, new Set([seKey(1, 1)]), '2026-10-04');
    expect(seasons.map((s) => s.season)).toEqual([1, 2, 0]);
    expect(seasons[0]).toMatchObject({ total: 3, aired: 3, watched: 1 });
    expect(seasons[1]).toMatchObject({ total: 2, aired: 1 });
  });
});

describe('episodesUpTo', () => {
  it('includes earlier seasons and skips specials', () => {
    expect(episodesUpTo(episodes, 2, 1).map((e) => seKey(e.season, e.episode))).toEqual(['1:1', '1:2', '1:3', '2:1']);
  });
});
