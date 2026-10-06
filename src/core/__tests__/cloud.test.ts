import { fromCloudEpisode, fromCloudTitle, planPull, toCloudEpisode, toCloudTitle } from '../cloud';
import { title, watched } from './fixtures';

describe('cloud rows', () => {
  it('round-trips records exactly, whatever timestamp format Postgres answers with', () => {
    const t = title({ type: 'movie', tmdbId: 7, rating: 4.5, watchedAt: '2026-03-01', imdbId: 'tt1', updatedAt: '2026-03-02T10:00:00.120Z' });
    const row = { ...toCloudTitle(t), rating: '4.5', added_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-03-02T10:00:00.12+00:00' };
    expect(fromCloudTitle(row)).toEqual(t);

    const e = watched(1, 2);
    const episodeRow = { ...toCloudEpisode(e), watched_at: '2026-01-02T20:00:00+00:00', updated_at: '2026-01-02T20:00:00+00:00' };
    expect(fromCloudEpisode(episodeRow)).toEqual(e);
  });

  it('keeps the same keys the device stores, so content comparisons match', () => {
    expect(Object.keys(fromCloudTitle(toCloudTitle(title()))).sort()).toEqual(Object.keys(title()).sort());
    expect(Object.keys(fromCloudEpisode(toCloudEpisode(watched(1, 1)))).sort()).toEqual(Object.keys(watched(1, 1)).sort());
  });
});

describe('planPull', () => {
  const older = '2026-02-01T00:00:00.000Z';
  const newer = '2026-03-01T00:00:00.000Z';

  it('takes new records and newer versions, and confirms identical ones', () => {
    const local = { titles: [title({ tmdbId: 1, updatedAt: older }), title({ tmdbId: 2 })], episodes: [watched(1, 1)] };
    const remote = {
      titles: [title({ tmdbId: 1, state: 'completed', updatedAt: newer }), title({ tmdbId: 2 }), title({ tmdbId: 3 })],
      episodes: [watched(1, 1)],
    };
    const { adopt, confirm } = planPull(local, remote);
    expect(adopt.titles.map((t) => t.tmdbId)).toEqual([1, 3]);
    expect(confirm.titles.map((t) => t.tmdbId)).toEqual([2]);
    expect(confirm.episodes).toHaveLength(1);
    expect(adopt.episodes).toHaveLength(0);
  });

  it('leaves newer local changes alone so the next push sends them', () => {
    const local = { titles: [title({ state: 'dropped', updatedAt: newer })], episodes: [watched(1, 1, { deleted: true, updatedAt: newer })] };
    const remote = { titles: [title({ updatedAt: older })], episodes: [watched(1, 1, { updatedAt: older })] };
    const { adopt, confirm } = planPull(local, remote);
    expect(adopt).toEqual({ titles: [], episodes: [] });
    expect(confirm).toEqual({ titles: [], episodes: [] });
  });

  it('settles ties on content the same way on every device', () => {
    const a = title({ name: 'A', updatedAt: newer });
    const b = title({ name: 'B', updatedAt: newer });
    const onFirst = planPull({ titles: [a], episodes: [] }, { titles: [b], episodes: [] });
    const onSecond = planPull({ titles: [b], episodes: [] }, { titles: [a], episodes: [] });
    // Exactly one side adopts the other's version, so both end up with the same one.
    expect(onFirst.adopt.titles.length + onSecond.adopt.titles.length).toBe(1);
  });

  it('brings back removals as tombstones', () => {
    const local = { titles: [title({ updatedAt: older })], episodes: [] };
    const remote = { titles: [title({ deleted: true, updatedAt: newer })], episodes: [] };
    expect(planPull(local, remote).adopt.titles[0].deleted).toBe(true);
  });
});
