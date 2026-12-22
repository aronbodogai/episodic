import { getLocales } from 'expo-localization';

import { ENGLISH, needsEnglishFallback, requestLanguage, type TitleLanguage } from '@/core/title-language';
import type { MediaType } from '@/core/types';
import { getTmdbConfig, tmdbTokenRejected } from '@/services/config';
import { fetchWithTimeout } from '@/services/http';

import type {
  TmdbCollection,
  TmdbCollectionSummary,
  TmdbFindResult,
  TmdbKeyword,
  TmdbMovieDetails,
  TmdbPaged,
  TmdbSearchResult,
  TmdbTvDetails,
} from './types';

/**
 * TMDB is called straight from the device. Images load from TMDB's CDN (see images.ts),
 * never through our own servers.
 */

export class TmdbError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | undefined>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let titleLanguage: TitleLanguage = 'device';

/** Set from the saved settings, so every request asks TMDB for the chosen language. */
export function setTitleLanguage(preference: TitleLanguage) {
  titleLanguage = preference;
}

function language(): string {
  return requestLanguage(titleLanguage, getLocales()[0]?.languageTag ?? ENGLISH);
}

function query(params: Params): string {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

async function request<T>(path: string, params: Params = {}): Promise<T> {
  const config = getTmdbConfig();
  let token = config.token;
  if (!token) {
    throw new TmdbError('No TMDB token configured. Add EXPO_PUBLIC_TMDB_READ_TOKEN to .env.local.', 0);
  }
  const url = `${config.baseUrl}${path}?${query({ language: language(), ...params })}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    } catch {
      throw new TmdbError("Can't reach TMDB. Check your connection and try again.", 0);
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * (attempt + 1));
      continue;
    }
    if (res.status === 401) {
      const fallback = tmdbTokenRejected(token);
      if (fallback) {
        token = fallback;
        continue;
      }
      throw new TmdbError('TMDB rejected the token. It may have been rotated.', 401);
    }
    if (res.status === 404) throw new TmdbError('TMDB has no entry for this title.', 404);
    if (!res.ok) throw new TmdbError(`TMDB returned an error (${res.status}). Try again later.`, res.status);
    try {
      return (await res.json()) as T;
    } catch {
      throw new TmdbError("TMDB's answer didn't arrive in full. Try again.", 0);
    }
  }
  throw new TmdbError('TMDB is busy right now. Try again in a moment.', 429);
}

/** TMDB allows 20 appended sub-requests per call. */
const MAX_APPEND = 20;

/**
 * Titles TMDB has no translation for come back in their original language. Ask once more in English
 * and use those titles instead, so a Japanese anime reads as its English name.
 */
async function withEnglishTitles(path: string, params: Params, page: TmdbPaged<TmdbSearchResult>) {
  if (!page.results.some((r) => needsEnglishFallback(searchNames(r), language()))) return page;
  try {
    const english = await request<TmdbPaged<TmdbSearchResult>>(path, { ...params, language: ENGLISH });
    const byId = new Map(english.results.map((r) => [r.id, r]));
    for (const r of page.results) {
      const en = byId.get(r.id);
      if (!en || !needsEnglishFallback(searchNames(r), language())) continue;
      if (r.name !== undefined && en.name) r.name = en.name;
      if (r.title !== undefined && en.title) r.title = en.title;
    }
  } catch {
    // The original titles are still right, just not translated.
  }
  return page;
}

function searchNames(r: TmdbSearchResult) {
  return { name: r.name ?? r.title, originalName: r.original_name ?? r.original_title, originalLanguage: r.original_language };
}

function pagedWithEnglish(path: string, params: Params = {}) {
  return request<TmdbPaged<TmdbSearchResult>>(path, params).then((page) => withEnglishTitles(path, params, page));
}

export const tmdb = {
  searchMulti(q: string, page = 1) {
    return pagedWithEnglish('/search/multi', { query: q, page, include_adult: false });
  },

  searchMovie(q: string, year?: number | null) {
    return pagedWithEnglish('/search/movie', { query: q, year: year ?? undefined, include_adult: false });
  },

  searchTv(q: string, year?: number | null) {
    return pagedWithEnglish('/search/tv', {
      query: q,
      first_air_date_year: year ?? undefined,
      include_adult: false,
    });
  },

  trendingTv() {
    return pagedWithEnglish('/trending/tv/week');
  },

  async tvDetails(id: number, extra: string[] = []) {
    const details = await request<TmdbTvDetails>(`/tv/${id}`, {
      append_to_response: ['external_ids', 'watch/providers', ...extra].slice(0, MAX_APPEND).join(','),
    });
    if (needsEnglishFallback({ name: details.name, originalName: details.original_name, originalLanguage: details.original_language }, language())) {
      try {
        const english = await request<{ name: string }>(`/tv/${id}`, { language: ENGLISH });
        if (english.name) details.name = english.name;
      } catch {
        // Keep the original title.
      }
    }
    return details;
  },

  /** Show details plus every listed season, batched to stay under the append limit. */
  async tvWithSeasons(id: number, seasonNumbers: readonly number[]) {
    const batches: number[][] = [];
    for (let i = 0; i < seasonNumbers.length; i += MAX_APPEND) batches.push(seasonNumbers.slice(i, i + MAX_APPEND));
    const responses = await Promise.all(
      batches.map((batch) =>
        request<TmdbTvDetails>(`/tv/${id}`, { append_to_response: batch.map((n) => `season/${n}`).join(',') }),
      ),
    );
    return responses.flatMap((r, i) => batches[i].map((n) => r[`season/${n}`]).filter((s) => s !== undefined));
  },

  async movieDetails(id: number) {
    const details = await request<TmdbMovieDetails>(`/movie/${id}`, { append_to_response: 'release_dates,watch/providers' });
    if (needsEnglishFallback({ name: details.title, originalName: details.original_title, originalLanguage: details.original_language }, language())) {
      try {
        const english = await request<{ title: string }>(`/movie/${id}`, { language: ENGLISH });
        if (english.title) details.title = english.title;
      } catch {
        // Keep the original title.
      }
    }
    return details;
  },

  searchCollection(q: string) {
    return request<TmdbPaged<TmdbCollectionSummary>>('/search/collection', { query: q, include_adult: false });
  },

  collectionDetails(id: number) {
    return request<TmdbCollection>(`/collection/${id}`);
  },

  searchKeyword(q: string) {
    return request<TmdbPaged<TmdbKeyword>>('/search/keyword', { query: q });
  },

  keyword(id: number) {
    return request<TmdbKeyword>(`/keyword/${id}`);
  },

  /** Shows or movies tagged with a keyword, most popular first, up to `maxPages` pages of 20. */
  async discoverByKeyword(type: MediaType, keywordId: number, maxPages = 3) {
    const page = (n: number) =>
      request<TmdbPaged<TmdbSearchResult>>(`/discover/${type}`, {
        with_keywords: keywordId,
        sort_by: 'popularity.desc',
        include_adult: false,
        page: n,
      });
    const first = await page(1);
    const more = Array.from({ length: Math.min(first.total_pages, maxPages) - 1 }, (_, i) => i + 2);
    const rest = await Promise.all(more.map(page));
    return [first, ...rest].flatMap((p) => p.results);
  },

  findByImdb(imdbId: string) {
    return request<TmdbFindResult>(`/find/${imdbId}`, { external_source: 'imdb_id' });
  },

  /**
   * TheTVDB numbers shows, seasons and episodes from separate counters, so one ID can find
   * an unrelated show and episode: read only the results for the kind you looked up.
   */
  findByTvdb(tvdbId: number) {
    return request<TmdbFindResult>(`/find/${tvdbId}`, { external_source: 'tvdb_id' });
  },
};

/** Runs `task` over `items` with limited concurrency, keeping well under TMDB's rate limit. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await task(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
