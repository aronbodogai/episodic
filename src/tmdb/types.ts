/** The parts of TMDB responses the app reads. https://developer.themoviedb.org/reference */

export interface TmdbPaged<T> {
  page: number;
  results: T[];
  total_pages: number;
  total_results: number;
}

export interface TmdbSearchResult {
  id: number;
  media_type?: 'tv' | 'movie' | 'person';
  name?: string;
  title?: string;
  first_air_date?: string;
  release_date?: string;
  original_name?: string;
  original_title?: string;
  original_language?: string;
  poster_path: string | null;
  overview?: string;
  popularity?: number;
}

export interface TmdbEpisode {
  id: number;
  season_number: number;
  episode_number: number;
  name: string;
  air_date: string | null;
  episode_type?: string | null;
  runtime?: number | null;
  overview?: string;
}

export interface TmdbSeason {
  season_number: number;
  name: string;
  episode_count: number;
  air_date: string | null;
  episodes?: TmdbEpisode[];
}

export interface TmdbProvider {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
  display_priority: number;
}

export interface TmdbRegionProviders {
  link?: string;
  flatrate?: TmdbProvider[];
  free?: TmdbProvider[];
  ads?: TmdbProvider[];
  rent?: TmdbProvider[];
  buy?: TmdbProvider[];
}

export interface TmdbWatchProviders {
  results: Record<string, TmdbRegionProviders>;
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export interface TmdbTvDetails {
  id: number;
  name: string;
  original_name?: string;
  original_language?: string;
  first_air_date: string | null;
  status: string;
  number_of_seasons: number;
  number_of_episodes?: number;
  networks?: { id: number; name: string }[];
  poster_path: string | null;
  backdrop_path: string | null;
  overview: string;
  genres: TmdbGenre[];
  next_episode_to_air: TmdbEpisode | null;
  last_episode_to_air: TmdbEpisode | null;
  seasons: TmdbSeason[];
  external_ids?: { imdb_id: string | null; tvdb_id?: number | null };
  'watch/providers'?: TmdbWatchProviders;
  [season: `season/${number}`]: TmdbSeason | undefined;
}

/** TMDB release types: https://developer.themoviedb.org/reference/movie-release-dates */
export const RELEASE_TYPE = {
  premiere: 1,
  theatricalLimited: 2,
  theatrical: 3,
  digital: 4,
  physical: 5,
  tv: 6,
} as const;

export interface TmdbReleaseDates {
  results: {
    iso_3166_1: string;
    release_dates: { type: number; release_date: string; certification?: string; note?: string }[];
  }[];
}

/** A movie series, such as the Harry Potter Collection. TMDB groups movies only, never shows. */
export interface TmdbCollectionSummary {
  id: number;
  name: string;
  poster_path: string | null;
  backdrop_path: string | null;
}

export interface TmdbCollection extends TmdbCollectionSummary {
  overview: string;
  /** The movies, in no particular order. Unannounced ones have an empty `release_date`. */
  parts: TmdbSearchResult[];
}

/**
 * A TMDB keyword, such as "star trek". Anyone can tag a title with one, so a keyword is the only
 * grouping TMDB has that spans shows and movies, which makes it what the app calls a franchise.
 */
export interface TmdbKeyword {
  id: number;
  name: string;
}

export interface TmdbMovieDetails {
  id: number;
  title: string;
  original_title?: string;
  original_language?: string;
  release_date: string | null;
  runtime: number | null;
  status: string;
  poster_path: string | null;
  backdrop_path: string | null;
  overview: string;
  genres: TmdbGenre[];
  imdb_id: string | null;
  belongs_to_collection?: TmdbCollectionSummary | null;
  release_dates?: TmdbReleaseDates;
  'watch/providers'?: TmdbWatchProviders;
}

export interface TmdbFindResult {
  movie_results: TmdbSearchResult[];
  tv_results: TmdbSearchResult[];
  tv_episode_results?: { show_id: number; season_number: number; episode_number: number }[];
}
