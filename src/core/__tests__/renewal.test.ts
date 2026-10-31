import { announcedSeasons, renewalStatus, type RenewalInput } from '../renewal';

const today = '2026-10-30';

function show(overrides: Partial<RenewalInput> = {}): RenewalInput {
  return {
    tmdbStatus: 'Returning Series',
    tmdbSeasons: [{ number: 1, airDate: '2024-03-21' }],
    lastAiredSeason: 1,
    airingNow: false,
    tvmaze: null,
    ...overrides,
  };
}

describe('renewalStatus', () => {
  it('says nothing more while the current season is airing', () => {
    expect(renewalStatus(show({ airingNow: true }), today)).toEqual({ kind: 'airing' });
  });

  it('confirms an announced season without a date (3 Body Problem on TVmaze)', () => {
    const tvmaze = { status: 'Running', seasons: [{ number: 1, airDate: '2024-03-21' }, { number: 2, airDate: null }] };
    expect(renewalStatus(show({ tvmaze }), today)).toEqual({ kind: 'confirmed', season: 2, date: null });
  });

  it('confirms a season only TMDB lists', () => {
    const tmdbSeasons = [{ number: 1, airDate: '2024-03-21' }, { number: 2, airDate: null }];
    expect(renewalStatus(show({ tmdbSeasons }), today)).toEqual({ kind: 'confirmed', season: 2, date: null });
  });

  it('takes the premiere date from whichever source has one, and the next season over later ones', () => {
    const tvmaze = {
      status: 'Running',
      seasons: [
        { number: 7, airDate: null },
        { number: 8, airDate: null },
      ],
    };
    const tmdbSeasons = [{ number: 7, airDate: '2027-01-15' }];
    expect(renewalStatus(show({ lastAiredSeason: 6, tmdbSeasons, tvmaze }), today)).toEqual({
      kind: 'confirmed',
      season: 7,
      date: '2027-01-15',
    });
  });

  it("doesn't count a season that already premiered as announced", () => {
    // TMDB can date the last season before its first episode counts as aired.
    const tmdbSeasons = [{ number: 2, airDate: '2026-10-01' }];
    expect(renewalStatus(show({ lastAiredSeason: 1, tmdbSeasons }), today)).toEqual({ kind: 'awaiting' });
  });

  it('is waiting on a renewal when nothing past the last season is listed (Shrinking)', () => {
    const tvmaze = { status: 'Running', seasons: [{ number: 3, airDate: '2026-01-28' }] };
    expect(renewalStatus(show({ lastAiredSeason: 3, tvmaze }), today)).toEqual({ kind: 'awaiting' });
    expect(renewalStatus(show({ tvmaze: { status: 'To Be Determined', seasons: [] } }), today)).toEqual({ kind: 'awaiting' });
  });

  it('reports ended and canceled shows', () => {
    expect(renewalStatus(show({ tmdbStatus: 'Ended' }), today)).toEqual({ kind: 'ended' });
    expect(renewalStatus(show({ tmdbStatus: 'Canceled' }), today)).toEqual({ kind: 'canceled' });
    // TVmaze tends to mark a show ended first (The Bear).
    expect(renewalStatus(show({ tvmaze: { status: 'Ended', seasons: [] } }), today)).toEqual({ kind: 'ended' });
  });

  it('lets an announced season win over an ended status, for revivals', () => {
    const tvmaze = { status: 'Ended', seasons: [{ number: 2, airDate: null }] };
    expect(renewalStatus(show({ tmdbStatus: 'Ended', tvmaze }), today)).toEqual({ kind: 'confirmed', season: 2, date: null });
  });

  it('confirms the first season of a show in production', () => {
    expect(renewalStatus(show({ tmdbStatus: 'In Production', tmdbSeasons: [], lastAiredSeason: null }), today)).toEqual({
      kind: 'confirmed',
      season: 1,
      date: null,
    });
  });
});

describe('announcedSeasons', () => {
  it('lists every season past the last one that aired, once, with the earliest date either source has', () => {
    const tmdbSeasons = [
      { number: 6, airDate: '2025-02-01' },
      { number: 7, airDate: '2027-02-01' },
    ];
    const tvmaze = {
      status: 'Running',
      seasons: [
        { number: 8, airDate: null },
        { number: 7, airDate: '2027-01-15' },
      ],
    };
    expect(announcedSeasons(show({ lastAiredSeason: 6, tmdbSeasons, tvmaze }), today)).toEqual([
      { number: 7, airDate: '2027-01-15' },
      { number: 8, airDate: null },
    ]);
  });

  it('is empty when nothing past the last season is listed', () => {
    expect(announcedSeasons(show(), today)).toEqual([]);
  });
});
