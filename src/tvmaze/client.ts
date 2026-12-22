import type { TvmazeEpisode } from '@/core/airtime';
import { normalizeDate } from '@/core/dates';
import { rateLimiter } from '@/core/rate-limit';
import type { AnnouncedSeason } from '@/core/renewal';
import { fetchWithTimeout } from '@/services/http';

/**
 * TVmaze, for exact air times and announced seasons (https://www.tvmaze.com/api). Called straight from the device like TMDB:
 * no key, and every endpoint allows cross-origin requests, so the web app can call it too.
 * The data is CC BY-SA 4.0: the About screen credits TVmaze and links to it.
 */

const BASE_URL = 'https://api.tvmaze.com';

export class TvmazeError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** TVmaze allows at least 20 calls every 10 seconds per IP address. */
const slot = rateLimiter(20, 10_000);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Returns null for 404. `cost` counts the redirect a lookup answers with as a second call. */
async function request<T>(path: string, cost = 1): Promise<T | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await slot(cost);
    let res: Response;
    try {
      res = await fetchWithTimeout(`${BASE_URL}${path}`, { headers: { Accept: 'application/json' } });
    } catch {
      throw new TvmazeError("Can't reach TVmaze.", 0);
    }
    if (res.status === 429) {
      // The limit can be stricter at times: back off for a few seconds and try again.
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 3000 * (attempt + 1));
      continue;
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new TvmazeError(`TVmaze returned an error (${res.status}).`, res.status);
    return (await res.json()) as T;
  }
  throw new TvmazeError('TVmaze is busy right now.', 429);
}

export const tvmaze = {
  /**
   * The TVmaze show for TheTVDB or IMDb IDs, which TMDB lists for most shows. TVmaze can't look up
   * TMDB IDs. A match answers with a redirect to the show, which fetch follows.
   */
  async lookupShow(ids: { tvdb?: number | null; imdb?: string | null }): Promise<number | null> {
    const queries = [ids.tvdb ? `thetvdb=${ids.tvdb}` : null, ids.imdb ? `imdb=${encodeURIComponent(ids.imdb)}` : null];
    for (const q of queries) {
      if (!q) continue;
      const show = await request<{ id: number }>(`/lookup/shows?${q}`, 2);
      if (show) return show.id;
    }
    return null;
  },

  /** Every regular episode, without specials. Null when TVmaze no longer has the show. */
  episodes(showId: number) {
    return request<TvmazeEpisode[]>(`/shows/${showId}/episodes`);
  },

  /** The show's status and seasons, including announced ones without a date. Null when TVmaze no longer has the show. */
  async renewal(showId: number): Promise<{ status: string; seasons: AnnouncedSeason[] } | null> {
    const show = await request<TvmazeShow>(`/shows/${showId}?embed=seasons`);
    if (!show) return null;
    return {
      status: show.status,
      seasons: (show._embedded?.seasons ?? []).map((s) => ({ number: s.number, airDate: normalizeDate(s.premiereDate) })),
    };
  },
};

interface TvmazeShow {
  /** "Running", "Ended", "To Be Determined" or "In Development". */
  status: string;
  _embedded?: { seasons?: { number: number; premiereDate: string | null }[] };
}
