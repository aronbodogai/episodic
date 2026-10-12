import {
  backlog,
  comparisons,
  completion,
  computeStats,
  formatDuration,
  formatTimes,
  localDate,
  project,
  streaks,
  watchEvents,
  watchYears,
  type StatsInput,
} from '../stats';
import { ep, title, watched } from './fixtures';

const TODAY = '2026-10-12';

function input(overrides: Partial<StatsInput> = {}): StatsInput {
  return {
    titles: [title({ tmdbId: 1, name: 'Night Ferry' }), title({ tmdbId: 2, name: 'Long Shadow' })],
    watched: [],
    episodes: new Map(),
    showGenres: new Map(),
    movies: new Map(),
    today: TODAY,
    ...overrides,
  };
}

/** An episode watched on a local date, at noon so no time zone moves it to another day. */
function seen(showId: number, season: number, episode: number, date: string) {
  return watched(season, episode, { showId, watchedAt: new Date(`${date}T12:00:00`).toISOString() });
}

describe('watchEvents', () => {
  it('uses the episode runtime, then the show average, then the library average', () => {
    const episodes = new Map([
      [1, [ep(1, 1, '2025-01-01', 'standard', 50), ep(1, 2, '2025-01-08', 'standard', 30), ep(1, 3, '2025-01-15')]],
      [2, [ep(1, 1, '2025-01-01')]],
    ]);
    const events = watchEvents(
      input({
        episodes,
        watched: [seen(1, 1, 1, '2026-01-01'), seen(1, 1, 3, '2026-01-02'), seen(2, 1, 1, '2026-01-03')],
      }),
    );
    expect(events.map((e) => e.minutes)).toEqual([50, 40, 40]);
    expect(events.map((e) => e.estimated)).toEqual([false, true, true]);
  });

  it('falls back to a default when no runtime is known anywhere', () => {
    const events = watchEvents(input({ watched: [seen(1, 1, 1, '2026-01-01')] }));
    expect(events[0].minutes).toBe(40);
  });

  it('counts watched movies only, with their own date and runtime', () => {
    const movies = new Map([[10, { runtime: 120, genres: ['Drama'] }]]);
    const events = watchEvents(
      input({
        titles: [
          title({ type: 'movie', tmdbId: 10, state: 'completed', watchedAt: '2026-03-04' }),
          title({ type: 'movie', tmdbId: 11, state: 'planned' }),
        ],
        movies,
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ date: '2026-03-04', minutes: 120, type: 'movie', genres: ['Drama'], estimated: false });
  });

  it('ignores episode marks for shows that are no longer in the library', () => {
    expect(watchEvents(input({ watched: [seen(99, 1, 1, '2026-01-01')] }))).toEqual([]);
  });
});

describe('localDate', () => {
  it('keeps plain dates and converts timestamps to the local day', () => {
    expect(localDate('2026-03-04')).toBe('2026-03-04');
    expect(localDate(new Date('2026-03-04T12:00:00').toISOString())).toBe('2026-03-04');
    expect(localDate('nonsense')).toBeNull();
  });
});

describe('streaks', () => {
  it('finds the longest run and the one still going', () => {
    const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-10', '2026-10-11'];
    expect(streaks(dates, TODAY)).toEqual({ longest: 3, current: 2 });
  });

  it('breaks the current streak after a missed day', () => {
    expect(streaks(['2026-10-09'], TODAY)).toEqual({ longest: 1, current: 0 });
  });

  it('keeps the streak open while today is not over yet', () => {
    expect(streaks(['2026-10-12', '2026-10-11'], TODAY).current).toBe(2);
  });
});

describe('computeStats', () => {
  const episodes = new Map([
    [1, [ep(1, 1, '2025-01-01', 'standard', 60), ep(1, 2, '2025-01-08', 'standard', 60)]],
    [2, [ep(1, 1, '2025-01-01', 'standard', 30)]],
  ]);
  const base = input({
    episodes,
    showGenres: new Map([
      [1, ['Drama', 'Mystery']],
      [2, ['Drama']],
    ]),
    titles: [
      title({ tmdbId: 1, name: 'Night Ferry' }),
      title({ tmdbId: 2, name: 'Long Shadow' }),
      title({ type: 'movie', tmdbId: 10, name: 'Quiet Harbor', state: 'completed', watchedAt: '2025-12-31', rating: 4.5 }),
      title({ type: 'movie', tmdbId: 11, name: 'Loud Harbor', state: 'completed', watchedAt: '2026-02-01', rating: 2 }),
    ],
    movies: new Map([
      [10, { runtime: 100, genres: ['Drama'] }],
      [11, { runtime: 90, genres: ['Action'] }],
    ]),
    watched: [seen(1, 1, 1, '2026-01-05'), seen(1, 1, 2, '2026-01-06'), seen(2, 1, 1, '2026-01-06')],
  });
  const events = watchEvents(base);

  it('adds up shows and movies', () => {
    const s = computeStats(base, events, 'all');
    expect(s.tvMinutes).toBe(150);
    expect(s.movieMinutes).toBe(190);
    expect(s.totalMinutes).toBe(340);
    expect(s.episodeCount).toBe(3);
    expect(s.movieCount).toBe(2);
    expect(s.estimatedCount).toBe(0);
    expect(s.activeDays).toBe(4);
    expect(s.firstDate).toBe('2025-12-31');
  });

  it('narrows to one year', () => {
    const s = computeStats(base, events, 2026);
    expect(s.movieCount).toBe(1);
    expect(s.totalMinutes).toBe(150 + 90);
    expect(watchYears(events)).toEqual([2026, 2025]);
  });

  it('ranks shows and genres by time', () => {
    const s = computeStats(base, events, 'all');
    expect(s.topShows.map((t) => [t.name, t.minutes, t.episodes])).toEqual([
      ['Night Ferry', 120, 2],
      ['Long Shadow', 30, 1],
    ]);
    expect(s.genres[0]).toEqual({ genre: 'Drama', minutes: 120 + 30 + 100 });
    expect(s.genres.map((g) => g.genre)).toContain('Mystery');
  });

  it('finds the busiest month and day and spreads minutes over weekdays', () => {
    const s = computeStats(base, events, 'all');
    expect(s.busiestMonth).toEqual({ month: '2026-01', minutes: 150 });
    expect(s.busiestDay).toEqual({ date: '2025-12-31', minutes: 100 });
    expect(s.weekdays.reduce((a, b) => a + b, 0)).toBe(340);
  });

  it('averages minutes per day over the whole period', () => {
    const s = computeStats(base, events, 'all');
    // 2025-12-31 to 2026-10-12 inclusive is 286 days.
    expect(s.minutesPerDay).toBeCloseTo(340 / 286, 5);
  });

  it('summarises ratings of movies watched in the period', () => {
    const all = computeStats(base, events, 'all').ratings;
    expect(all.count).toBe(2);
    expect(all.average).toBeCloseTo(3.25);
    expect(all.distribution[8]).toBe(1);
    expect(all.distribution[3]).toBe(1);
    expect(all.best[0]).toMatchObject({ name: 'Quiet Harbor', rating: 4.5 });
    expect(computeStats(base, events, 2026).ratings.count).toBe(1);
  });

  it('copes with an empty library', () => {
    const s = computeStats(input(), [], 'all');
    expect(s.totalMinutes).toBe(0);
    expect(s.firstDate).toBeNull();
    expect(s.busiestMonth).toBeNull();
    expect(s.ratings.average).toBeNull();
  });
});

describe('project', () => {
  const day = (date: string, minutes: number) => ({
    date,
    minutes,
    type: 'tv' as const,
    tmdbId: 1,
    genres: [],
    estimated: false,
  });

  it('carries on at the pace of the last 90 days', () => {
    const events = [day('2025-01-01', 10_000), day('2026-09-01', 900)];
    const p = project(events, TODAY, 'recent');
    expect(p.basisDays).toBe(90);
    expect(p.minutesPerDay).toBeCloseTo(10);
    const ten = p.projections[0];
    expect(ten.years).toBe(10);
    expect(ten.endYear).toBe(2036);
    expect(ten.addedMinutes).toBe(Math.round(10 * 365.25 * 10));
    expect(ten.totalMinutes).toBe(10_900 + ten.addedMinutes);
  });

  it('does not stretch a short history thin', () => {
    const p = project([day('2026-10-09', 400)], TODAY, 'recent');
    expect(p.basisDays).toBe(4);
    expect(p.minutesPerDay).toBe(100);
  });

  it('projects nothing but the total when nothing was watched', () => {
    const p = project([], TODAY, 'year');
    expect(p.minutesPerDay).toBe(0);
    expect(p.projections.map((x) => x.totalMinutes)).toEqual([0, 0, 0]);
  });
});

describe('backlog', () => {
  it('adds up aired episodes not watched yet, and watchlist movies', () => {
    const episodes = new Map([[1, [ep(1, 1, '2025-01-01', 'standard', 50), ep(1, 2, '2025-01-08', 'standard', 50), ep(1, 3, '2099-01-01', 'standard', 50)]]]);
    const b = backlog(
      input({
        episodes,
        titles: [title({ tmdbId: 1 }), title({ type: 'movie', tmdbId: 10, state: 'planned' }), title({ tmdbId: 2, state: 'dropped' })],
        movies: new Map([[10, { runtime: 90, genres: [] }]]),
        watched: [seen(1, 1, 1, '2026-01-01')],
      }),
    );
    expect(b).toEqual({ minutes: 140, episodes: 1, movies: 1 });
  });
});

describe('completion', () => {
  it('counts titles by state for shows and movies', () => {
    const c = completion([
      title({ tmdbId: 1, state: 'completed' }),
      title({ tmdbId: 2, state: 'watching' }),
      title({ type: 'movie', tmdbId: 3, state: 'planned' }),
    ]);
    expect(c.tv).toEqual({ watching: 1, planned: 0, completed: 1, dropped: 0 });
    expect(c.movies.planned).toBe(1);
  });
});

describe('formatting', () => {
  it('shows the two biggest units', () => {
    expect(formatDuration(45)).toBe('45 min');
    expect(formatDuration(200)).toBe('3 h 20 min');
    expect(formatDuration(60)).toBe('1 h');
    expect(formatDuration(5 * 24 * 60 + 4 * 60)).toBe('5 d 4 h');
    expect(formatDuration(800 * 24 * 60)).toBe('2 y 70 d');
  });

  it('rounds comparison counts', () => {
    expect(formatTimes(12.4)).toBe('12');
    expect(formatTimes(2.44)).toBe('2.4');
    expect(formatTimes(0.04)).toBe('<0.1');
    expect(formatTimes(0)).toBe('0');
    expect(comparisons(558)[0].times).toBe(1);
  });
});
