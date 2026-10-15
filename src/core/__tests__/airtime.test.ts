import { airDay, carryAirStamps, compareAir, matchAirStamps, needsAirTimes, type TvmazeEpisode } from '../airtime';
import { episodeRelease, planDigests } from '../digest';
import { buildIcs } from '../ics';
import { isAired, seasonProgress, showProgress } from '../progress';
import { rateLimiter } from '../rate-limit';
import { ep, localStamp } from './fixtures';

// A US show airing Thursday 15 Oct at 21:00 in New York reaches Europe at 03:00 on Friday.
// TMDB only says 2026-10-15. The stamps below are built from local times, so the tests
// read the same in every time zone: "the airstamp falls on the 16th here".
const usEvening = ep(2, 5, '2026-10-15', 'standard', 45, localStamp('2026-10-16', 3));

function tvmaze(overrides: Partial<TvmazeEpisode> = {}): TvmazeEpisode {
  return { season: 2, number: 5, airdate: '2026-10-15', airtime: '21:00', airstamp: '2026-10-16T01:00:00+00:00', ...overrides };
}

describe('airDay', () => {
  it("falls back to TMDB's date without an air time", () => {
    expect(airDay(ep(1, 1, '2026-10-15'))).toBe('2026-10-15');
    expect(airDay(ep(1, 1, null))).toBeNull();
  });

  it("uses the air time's local date when there is one", () => {
    expect(airDay(usEvening)).toBe('2026-10-16');
    // An episode from a later time zone can land a day earlier than TMDB's date, too.
    expect(airDay(ep(1, 1, '2026-10-15', 'standard', null, localStamp('2026-10-14', 20)))).toBe('2026-10-14');
  });

  it("ignores an air time it can't read", () => {
    expect(airDay(ep(1, 1, '2026-10-15', 'standard', null, 'soon'))).toBe('2026-10-15');
  });
});

describe('compareAir', () => {
  it('orders by local day, then puts dated episodes before timed ones, then by time', () => {
    const late = ep(1, 2, '2026-10-16', 'standard', null, localStamp('2026-10-16', 22));
    const early = ep(1, 3, '2026-10-16', 'standard', null, localStamp('2026-10-16', 9));
    const allDay = ep(1, 4, '2026-10-16');
    const sorted = [late, usEvening, allDay, early, ep(1, 1, '2026-10-15')].sort(compareAir);
    expect(sorted.map((e) => e.episode)).toEqual([1, 4, 5, 3, 2]);
  });
});

describe('isAired and showProgress with air times', () => {
  it("doesn't count an episode as aired before its local day", () => {
    expect(isAired(usEvening, '2026-10-15')).toBe(false);
    expect(isAired(usEvening, '2026-10-16')).toBe(true);
    // Without a time, TMDB's date decides, as before.
    expect(isAired(ep(2, 5, '2026-10-15'), '2026-10-15')).toBe(true);
  });

  it('lists the episode as upcoming on its local day', () => {
    const episodes = [ep(2, 4, '2026-10-08'), usEvening];
    const p = showProgress(episodes, new Set(['2:4']), '2026-10-15');
    expect(p.next).toBeNull();
    expect(p.upcoming).toMatchObject({ season: 2, episode: 5 });
    expect(p.airedCount).toBe(1);

    const friday = showProgress(episodes, new Set(['2:4']), '2026-10-16');
    expect(friday.next).toMatchObject({ season: 2, episode: 5 });
  });

  it("dates a season by its first episode's local day", () => {
    const [season] = seasonProgress([ep(3, 1, '2026-10-15', 'standard', null, localStamp('2026-10-16', 3))], new Set(), '2026-10-01');
    expect(season.firstAirDate).toBe('2026-10-16');
  });
});

describe('digest with air times', () => {
  it("puts the episode in the digest of the day it airs locally", () => {
    expect(episodeRelease('Night Ferry', usEvening)?.date).toBe('2026-10-16');
    expect(episodeRelease('Night Ferry', ep(2, 5, '2026-10-15'))?.date).toBe('2026-10-15');

    const plans = planDigests([episodeRelease('Night Ferry', usEvening)!], { now: new Date(2026, 9, 15, 8, 0), hour: 9, minute: 0 });
    expect(plans).toHaveLength(1);
    expect(plans[0].date).toBe('2026-10-16');
    expect(plans[0].fireAt).toEqual(new Date(2026, 9, 16, 9, 0));
  });
});

describe('matchAirStamps', () => {
  it('takes the air time for the same episode on the same date', () => {
    const [e] = matchAirStamps([ep(2, 5, '2026-10-15')], [tvmaze()]);
    expect(e.airStamp).toBe('2026-10-16T01:00:00.000Z');
  });

  it('keeps the TMDB date when the dates disagree, so differently numbered shows stay as they were', () => {
    const [e] = matchAirStamps([ep(2, 5, '2026-10-22')], [tvmaze()]);
    expect(e.airStamp).toBeNull();
  });

  it('skips episodes TVmaze has no time for, and specials', () => {
    // Streaming releases have no airtime: their airstamp is a placeholder at noon UTC.
    const streaming = tvmaze({ airtime: '', airstamp: '2026-10-15T12:00:00+00:00' });
    expect(matchAirStamps([ep(2, 5, '2026-10-15')], [streaming])[0].airStamp).toBeNull();
    expect(matchAirStamps([ep(0, 1, '2026-10-15')], [tvmaze({ season: 0, number: null })])[0].airStamp).toBeNull();
    expect(matchAirStamps([ep(2, 6, '2026-10-15')], [tvmaze()])[0].airStamp).toBeNull();
    expect(matchAirStamps([ep(2, 5, null)], [tvmaze()])[0].airStamp).toBeNull();
  });
});

describe('carryAirStamps', () => {
  it('keeps earlier times only while the date is unchanged', () => {
    const before = [usEvening, ep(2, 6, '2026-10-22', 'standard', null, localStamp('2026-10-23', 3))];
    const now = carryAirStamps([ep(2, 5, '2026-10-15'), ep(2, 6, '2026-10-29')], before);
    expect(now[0].airStamp).toBe(usEvening.airStamp);
    expect(now[1].airStamp).toBeNull();
  });
});

describe('needsAirTimes', () => {
  it('only asks TVmaze about shows with episodes around now', () => {
    expect(needsAirTimes([ep(1, 1, '2026-10-13')], '2026-10-15')).toBe(true);
    expect(needsAirTimes([ep(1, 1, '2026-11-01')], '2026-10-15')).toBe(true);
    expect(needsAirTimes([ep(1, 1, '2026-10-12'), ep(1, 2, null)], '2026-10-15')).toBe(false);
  });
});

describe('buildIcs with air times', () => {
  it('writes timed events in UTC and credits TVmaze', () => {
    const ics = buildIcs(
      [
        { uid: 'ep-1-2-5', date: '2026-10-16', start: '2026-10-16T01:00:00.000Z', minutes: 45, title: 'Night Ferry S02E05' },
        { uid: 'ep-1-2-6', date: '2026-10-23', title: 'Night Ferry S02E06' },
      ],
      new Date(Date.UTC(2026, 9, 15, 9, 0)),
    );
    expect(ics).toContain('DTSTART:20261016T010000Z');
    expect(ics).toContain('DTEND:20261016T014500Z');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261023');
    expect(ics).toContain('X-WR-CALDESC:Air times from TVmaze');
  });

  it('leaves the credit out when nothing is timed', () => {
    expect(buildIcs([{ uid: 'x', date: '2026-10-23', title: 'x' }], new Date())).not.toContain('TVmaze');
  });
});

describe('rateLimiter', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('allows a burst up to the limit, then waits for the window to move', async () => {
    const slot = rateLimiter(3, 10_000);
    const started: number[] = [];
    const t0 = Date.now();
    const calls = Array.from({ length: 5 }, () => slot().then(() => started.push(Date.now() - t0)));
    await jest.advanceTimersByTimeAsync(0);
    expect(started).toEqual([0, 0, 0]);
    await jest.advanceTimersByTimeAsync(10_000);
    await Promise.all(calls);
    expect(started).toEqual([0, 0, 0, 10_000, 10_000]);
  });

  it('counts a call that costs two', async () => {
    const slot = rateLimiter(3, 10_000);
    await slot(2);
    let done = false;
    const next = slot(2).then(() => (done = true));
    await jest.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await next;
    expect(done).toBe(true);
  });
});
