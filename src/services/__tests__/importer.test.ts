import { toCsv } from '@/core/csv';
import type { TmdbFindResult, TmdbSearchResult } from '@/tmdb/types';

import { prepareImport } from '../importer';

// TMDB, as far as these exports need it.
const shows: Record<number, TmdbSearchResult> = { 100: { id: 1, name: 'Night Ferry', first_air_date: '2024-01-01', poster_path: null } };
const episodes: Record<number, [number, number, number]> = {
  1001: [1, 1, 1],
  1002: [1, 1, 2],
  // The Haunting: TheTVDB's one show is TMDB's Hill House.
  2001: [50, 1, 1],
  2002: [50, 1, 2],
};
const tvSearch: Record<string, TmdbSearchResult[]> = {
  'The Haunting': [{ id: 999, name: 'The Haunting', first_air_date: '2023-04-21', poster_path: null }],
};
const movieSearch: Record<string, TmdbSearchResult[]> = {
  'Paper Moon': [
    { id: 11, title: 'Paper Moon', release_date: '1997-01-01', poster_path: null, popularity: 38 },
    { id: 12, title: 'Paper Moon', release_date: '1953-01-01', poster_path: null, popularity: 3.5 },
  ],
  'Long Night': [
    { id: 21, title: 'Long Night', release_date: '2010-01-01', poster_path: null, popularity: 40 },
    { id: 22, title: 'Long Night', release_date: '1980-01-01', poster_path: null, popularity: 2 },
  ],
};

jest.mock('@/tmdb/client', () => {
  const paged = <T,>(results: T[]) => ({ page: 1, results, total_pages: 1, total_results: results.length });
  return {
    TmdbError: class TmdbError extends Error {},
    mapLimit: async <T, R>(items: readonly T[], _limit: number, task: (item: T) => Promise<R>) => {
      const out: R[] = [];
      for (const item of items) out.push(await task(item));
      return out;
    },
    tmdb: {
      findByTvdb: async (id: number): Promise<TmdbFindResult> => {
        const ep = episodes[id];
        return {
          movie_results: [],
          tv_results: shows[id] ? [shows[id]] : [],
          tv_episode_results: ep ? [{ show_id: ep[0], season_number: ep[1], episode_number: ep[2] }] : [],
        };
      },
      searchTv: async (q: string) => paged(tvSearch[q] ?? []),
      searchMovie: async (q: string) => paged(movieSearch[q] ?? []),
      tvDetails: async (id: number) => ({ id, name: id === 50 ? 'The Haunting of Hill House' : `Show ${id}`, first_air_date: '2018-10-12', poster_path: null }),
    },
  };
});

function csv(rows: Record<string, string>[]): string {
  const header = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return toCsv([header, ...rows.map((r) => header.map((h) => r[h] ?? ''))]);
}

const watch = (showId: number, epId: number, episode: number) => ({
  key: `watch-episode-${showId}-${epId}`,
  s_id: String(showId),
  ep_id: String(epId),
  s_no: '1',
  ep_no: String(episode),
  created_at: '2024-02-05 00:05:33',
});

describe('prepareImport for TV Time', () => {
  it('leaves out a show TMDB knows only by a namesake, and avoids guessing namesake movies', async () => {
    const v2 = csv([
      { key: 'user-series-100', s_id: '100', series_name: 'Night Ferry', is_followed: 'true', is_archived: 'false', is_for_later: 'false' },
      { key: 'user-series-200', s_id: '200', series_name: 'The Haunting', is_followed: 'true', is_archived: 'false', is_for_later: 'false' },
      watch(100, 1001, 1),
      watch(100, 1002, 2),
      watch(200, 2001, 1),
      watch(200, 2002, 2),
    ]);
    const movie = (uuid: string, name: string) => ({ type: 'watch', entity_type: 'movie', uuid, movie_name: name, created_at: '2020-01-01 10:00:00' });
    const v1 = csv([movie('a', 'Paper Moon'), movie('b', 'Paper Moon'), movie('c', 'Long Night')]);

    const preview = await prepareImport({
      name: 'gdpr-data.zip',
      files: [
        { name: 'tracking-prod-records-v2.csv', text: v2 },
        { name: 'tracking-prod-records.csv', text: v1 },
      ],
    });
    if (preview.kind !== 'external') throw new Error('expected an external preview');

    const tv = preview.rows.filter((r) => r.row.kind === 'tv');
    expect(tv.map((r) => [r.match?.title, r.episodes?.map((e) => `${e.showId}:S${e.season}E${e.episode}`)])).toEqual([
      ['Night Ferry', ['1:S1E1', '1:S1E2']],
      ['The Haunting of Hill House', ['50:S1E1', '50:S1E2']],
    ]);

    const movies = preview.rows.filter((r) => r.row.kind === 'movie');
    // Two Paper Moons without a year are two films: neither is guessed.
    expect(movies.map((r) => [r.row.title, r.match?.tmdbId ?? null, !!r.guessed])).toEqual([
      ['Paper Moon', null, false],
      ['Paper Moon', null, false],
      ['Long Night', 21, true],
    ]);
  });
});
