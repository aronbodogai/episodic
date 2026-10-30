import type { CatalogEpisode, TrackedTitle, WatchedEpisode } from '../types';

export function title(overrides: Partial<TrackedTitle> = {}): TrackedTitle {
  return {
    type: 'tv',
    tmdbId: 1,
    imdbId: null,
    name: 'Night Ferry',
    posterPath: null,
    year: 2024,
    state: 'watching',
    remind: true,
    rating: null,
    watchedAt: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deleted: false,
    ...overrides,
  };
}

export function watched(season: number, episode: number, overrides: Partial<WatchedEpisode> = {}): WatchedEpisode {
  return {
    showId: 1,
    season,
    episode,
    watchedAt: '2026-01-02T20:00:00.000Z',
    updatedAt: '2026-01-02T20:00:00.000Z',
    deleted: false,
    ...overrides,
  };
}

export function ep(
  season: number,
  episode: number,
  airDate: string | null,
  episodeType: string | null = 'standard',
  runtime: number | null = null,
  airStamp: string | null = null,
): CatalogEpisode {
  return { showId: 1, season, episode, name: `E${episode}`, airDate, airStamp, episodeType, runtime };
}

/** An ISO timestamp for a local date and time, so tests read the same in every time zone. */
export function localStamp(date: string, hour: number, minute = 0): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hour, minute).toISOString();
}
