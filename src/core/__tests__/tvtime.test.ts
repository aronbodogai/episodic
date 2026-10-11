import { toCsv } from '../csv';
import { applyExternalEpisodes, pickMatch, type MatchCandidate } from '../importing';
import { isTvTimeFile, mapSeasonEpisodes, parseTvTime, splitShowName, type EpisodeLookup } from '../tvtime';
import { watched } from './fixtures';

// The real exports' headers, so a renamed column fails here.
const V2_HEADER = [
  'runtime', 'key', 'gsi', 'created_at', 's_no', 'user_id', 'ep_no', 'ep_id', 's_id', 'total_series_runtime', 'ep_watch_count',
  'updated_at', 'series_follow_count', 'movie_watch_count', 'total_movies_runtime', 'is_followed', 'followed_at', 'is_archived',
  'most_recent_ep_watched', 'is_for_later', 'uuid', 'is_unitary', 'bulk_type', 'rewatch_count', 'is_special', 'movie_name',
  'series_name', 'season_number', 'episode_number',
];
const V1_HEADER = [
  'updated_at', 'type-uuid-n', 'watch_count', 'type', 'series_id', 'uuid', 'created_at', 'user_id', 'watches', 'runtime',
  'follow_date_range_key', 'alpha_range_key', 'entity_type', 'release_date', 'release_date_range_key', 'rewatch_count',
  'series_uuid', 'watch_date', 'season_number', 'episode_id', 'episode_number', 'total_series_runtime', 'total_movies_runtime',
  'unitarian', 'watched_episode_range_key', 'watch_date_range_key', 'country', 'bulk_type', 'movie_name', 'series_name',
];

function csv(header: string[], rows: Record<string, string>[]): string {
  return toCsv([header, ...rows.map((r) => header.map((h) => r[h] ?? ''))]);
}

function series(id: number, name: string, flags: { followed?: boolean; archived?: boolean; later?: boolean } = {}) {
  return {
    key: `user-series-${id}`,
    s_id: String(id),
    series_name: name,
    is_followed: String(flags.followed ?? true),
    is_archived: String(flags.archived ?? false),
    is_for_later: String(flags.later ?? false),
  };
}

function watch(showId: number, epId: number, season: number, episode: number, at: string) {
  return { key: `watch-episode-${showId}-${epId}`, s_id: String(showId), ep_id: String(epId), s_no: String(season), ep_no: String(episode), created_at: at, series_name: 'x' };
}

describe('parseTvTime', () => {
  const v2 = csv(V2_HEADER, [
    series(100, 'Night Ferry'),
    series(200, 'Copper Valley', { archived: true }),
    series(300, 'Harbour Lights', { later: true }),
    series(400, 'Not Started Yet'),
    series(500, 'Unfollowed', { followed: false }),
    series(600, 'Unfollowed But Watched', { followed: false }),
    watch(100, 1001, 1, 1, '2024-02-05 00:05:33'),
    watch(100, 1002, 1, 2, '2024-02-06 21:00:00'),
    watch(200, 2001, 1, 1, '2023-01-01 10:00:00'),
    watch(300, 3001, 2, 4, '2022-05-01 10:00:00'),
    watch(600, 6001, 1, 1, '2021-03-01 10:00:00'),
    { key: 'tracking-stats', ep_watch_count: '5' },
    { key: 'rewatch-episode-100-1001-1', s_id: '100', ep_id: '1001', s_no: '1', ep_no: '1', created_at: '2025-01-01 00:00:00' },
  ]);
  const v1 = csv(V1_HEADER, [
    // An older watch of an episode v2 has: the earlier date wins.
    { type: 'watch', entity_type: 'episode', series_id: '100', episode_id: '1001', season_number: '1', episode_number: '1', watch_date: '1700000000', created_at: '2023-11-14 22:13:20' },
    // A show only the old tracker knows.
    { type: 'watch', entity_type: 'episode', series_id: '700', episode_id: '7001', season_number: '3', episode_number: '9', watch_date: '1600000000', series_name: 'Old Tracker Show' },
    { type: 'follow', entity_type: 'movie', uuid: 'm1', movie_name: 'Paper Moon', release_date: '0001-01-01 00:00:00' },
    { type: 'watch', entity_type: 'movie', uuid: 'm1', movie_name: 'Paper Moon', release_date: '0001-01-01 00:00:00', created_at: '2019-09-09 16:40:20' },
    { type: 'follow', entity_type: 'movie', uuid: 'm2', movie_name: 'The Long Night', release_date: '2022-03-03 00:00:00' },
    { type: 'watch', entity_type: 'movie', uuid: 'm2', movie_name: 'The Long Night', watch_date_range_key: 'watch-date-1650618558', created_at: '2022-04-22 09:09:18' },
    { type: 'towatch', entity_type: 'movie', uuid: 'm3', movie_name: 'Someday', release_date: '2024-02-14 00:00:00' },
    { type: 'rewatch_count', entity_type: 'movie', uuid: 'm4', movie_name: 'Counted Only', release_date: '2021-10-15 00:00:00' },
    { 'type-uuid-n': 'count-watch-movie', watches: '[m1 m2 m4]' },
  ]);
  const data = parseTvTime([
    { name: 'gdpr-data/tracking-prod-records-v2.csv', text: v2 },
    { name: 'tracking-prod-records.csv', text: v1 },
  ]);

  it('maps TV Time statuses to library states', () => {
    const states = Object.fromEntries(data.shows.map((s) => [s.name, s.state]));
    expect(states).toEqual({
      'Night Ferry': 'watching',
      'Copper Valley': 'dropped',
      'Harbour Lights': 'planned',
      'Not Started Yet': 'planned',
      'Unfollowed But Watched': 'dropped',
      'Old Tracker Show': 'watching',
    });
  });

  it('keeps one watch per episode, with the earliest date, and ignores rewatches', () => {
    const night = data.episodes.filter((e) => e.showTvdbId === 100);
    expect(night).toEqual([
      { showTvdbId: 100, tvdbId: 1001, season: 1, episode: 1, watchedAt: '2023-11-14T22:13:20.000Z' },
      { showTvdbId: 100, tvdbId: 1002, season: 1, episode: 2, watchedAt: '2024-02-06T21:00:00.000Z' },
    ]);
    expect(data.episodes).toHaveLength(6);
  });

  it('reads watched and planned movies, without the placeholder release year', () => {
    expect(data.movies).toEqual([
      { name: 'Paper Moon', year: null, state: 'completed', watchedDate: '2019-09-09' },
      { name: 'The Long Night', year: 2022, state: 'completed', watchedDate: '2022-04-22' },
      { name: 'Someday', year: 2024, state: 'planned', watchedDate: null },
      { name: 'Counted Only', year: 2021, state: 'completed', watchedDate: null },
    ]);
  });

  it('recognizes its files in or out of a folder', () => {
    expect(isTvTimeFile('gdpr-data/tracking-prod-records-v2.csv')).toBe(true);
    expect(isTvTimeFile('Tracking-Prod-Records.csv')).toBe(true);
    expect(isTvTimeFile('__MACOSX/._tracking-prod-records.csv')).toBe(false);
    expect(isTvTimeFile('followed_tv_show.csv')).toBe(false);
  });
});

describe('mapSeasonEpisodes', () => {
  const eps = (season: number, from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({ tvdbId: season * 1000 + from + i, season, episode: from + i }));

  function lookupFrom(table: Record<number, [number, number, number] | null>) {
    const calls: number[] = [];
    const lookup: EpisodeLookup = async (id) => {
      calls.push(id);
      const hit = table[id];
      return hit ? { showId: hit[0], season: hit[1], episode: hit[2] } : null;
    };
    return { lookup, calls };
  }

  it('trusts a season whose last episode is numbered the same, after one lookup', async () => {
    const { lookup, calls } = lookupFrom({ 1010: [9, 1, 10] });
    const result = await mapSeasonEpisodes(eps(1, 1, 10), 9, lookup);
    expect(calls).toEqual([1010]);
    expect(result.get(1003)).toEqual({ showId: 9, season: 1, episode: 3 });
  });

  it('carries an offset across a season TMDB numbers on from the last', async () => {
    // TheTVDB's season 2 episodes 1 to 12 are TMDB's season 1 episodes 13 to 24.
    const { lookup, calls } = lookupFrom({ 2012: [9, 1, 24], 2001: [9, 1, 13] });
    const result = await mapSeasonEpisodes(eps(2, 1, 12), 9, lookup);
    expect(calls).toHaveLength(2);
    expect(result.get(2005)).toEqual({ showId: 9, season: 1, episode: 17 });
  });

  it('looks up each episode when the season was split differently, keeping numbers TMDB lacks', async () => {
    // TheTVDB's season 1 is TMDB's seasons 1 and 2; TMDB doesn't link episode 3.
    const { lookup, calls } = lookupFrom({ 1001: [9, 1, 1], 1002: [9, 1, 2], 1003: null, 1004: [9, 2, 2] });
    const result = await mapSeasonEpisodes(eps(1, 1, 4), 9, lookup);
    expect(calls.sort()).toEqual([1001, 1002, 1003, 1004]);
    expect([...result.values()]).toEqual([
      { showId: 9, season: 1, episode: 1 },
      { showId: 9, season: 1, episode: 2 },
      { showId: 9, season: 1, episode: 3 },
      { showId: 9, season: 2, episode: 2 },
    ]);
  });

  it('moves episodes TMDB doesn\'t link like their nearest linked neighbour', async () => {
    // Money Heist: TheTVDB's part 3 is TMDB's season 2, and TMDB links only its last episode.
    const { lookup } = lookupFrom({ 3008: [9, 2, 8] });
    const result = await mapSeasonEpisodes(eps(3, 1, 8), 9, lookup);
    expect([...result.values()].map((t) => `S${t.season}E${t.episode}`)).toEqual(['S2E1', 'S2E2', 'S2E3', 'S2E4', 'S2E5', 'S2E6', 'S2E7', 'S2E8']);
  });

  it("keeps TheTVDB's numbers when TMDB links nothing, for the show the person picks", async () => {
    const { lookup } = lookupFrom({});
    const result = await mapSeasonEpisodes(eps(3, 1, 2), null, lookup);
    expect([...result.values()]).toEqual([
      { showId: null, season: 3, episode: 1 },
      { showId: null, season: 3, episode: 2 },
    ]);
  });

  it('follows episodes TMDB files under another show', async () => {
    const { lookup } = lookupFrom({ 2001: [77, 1, 1], 2002: [77, 1, 2] });
    const result = await mapSeasonEpisodes(eps(2, 1, 2), 9, lookup);
    expect(result.get(2002)).toEqual({ showId: 77, season: 1, episode: 2 });
  });
});

describe('splitShowName', () => {
  it('splits off a year or a country', () => {
    expect(splitShowName('Reign (2013)')).toEqual({ title: 'Reign', year: 2013 });
    expect(splitShowName('MasterChef (US)')).toEqual({ title: 'MasterChef', year: null });
    expect(splitShowName('Charmed')).toEqual({ title: 'Charmed', year: null });
  });
});

describe('pickMatch for TV Time', () => {
  const c = (tmdbId: number, title: string, year: number | null, popularity: number, originalTitle?: string): MatchCandidate => ({
    tmdbId, title, year, posterPath: null, popularity, originalTitle,
  });

  it('guesses the clearly most popular film of that name, and says so', () => {
    const r = pickMatch({ title: 'Paper Moon', year: null }, [c(1, 'Paper Moon', 1953, 3.5), c(2, 'Paper Moon', 1997, 38)], { guess: true });
    expect(r.match?.tmdbId).toBe(2);
    expect(r.guessed).toBe(true);
  });

  it('leaves a close call to the person', () => {
    const r = pickMatch({ title: 'Lamp', year: null }, [c(1, 'Lamp', 2019, 19.1), c(2, 'Lamp', 1992, 18.9)], { guess: true });
    expect(r.match).toBeNull();
    expect(r.options.map((o) => o.tmdbId)).toEqual([1, 2]);
  });

  it('matches a title in another script by its original title', () => {
    const r = pickMatch({ title: '千と千尋の神隠し', year: null }, [c(129, 'Spirited Away', 2001, 41, '千と千尋の神隠し'), c(5, 'Ромашка', 2010, 1)]);
    expect(r.match?.tmdbId).toBe(129);
  });
});

describe('applyExternalEpisodes', () => {
  it('adds new marks, re-marks unwatched ones, and leaves existing ones alone', () => {
    const local = { titles: [], episodes: [watched(1, 1), watched(1, 2, { deleted: true })] };
    const now = '2026-10-10T00:00:00.000Z';
    const incoming = [
      { showId: 1, season: 1, episode: 1, watchedAt: '2020-01-01T00:00:00.000Z' },
      { showId: 1, season: 1, episode: 2, watchedAt: '2020-01-02T00:00:00.000Z' },
      { showId: 1, season: 1, episode: 3, watchedAt: '2020-01-04T00:00:00.000Z' },
      { showId: 1, season: 1, episode: 3, watchedAt: '2020-01-03T00:00:00.000Z' },
    ];
    const r = applyExternalEpisodes(local, incoming, now);
    expect(r.unchanged).toBe(1);
    expect(r.changes).toEqual([
      { showId: 1, season: 1, episode: 2, watchedAt: '2020-01-02T00:00:00.000Z', updatedAt: now, deleted: false },
      { showId: 1, season: 1, episode: 3, watchedAt: '2020-01-03T00:00:00.000Z', updatedAt: now, deleted: false },
    ]);
  });
});
