import type { SQLiteDatabase } from 'expo-sqlite';

import { airDay, compareAir } from '@/core/airtime';
import { addDays } from '@/core/dates';
import type { Renewal } from '@/core/renewal';
import type { CatalogEpisode } from '@/core/types';

import { inTransaction } from './db';

export interface ShowSummary {
  tmdbId: number;
  status: string | null;
  nextAirDate: string | null;
  seasonCount: number | null;
  backdropPath: string | null;
  overview: string | null;
  genres: string[];
  /** The show on TVmaze, for air times. Null until it's found there. */
  tvmazeId: number | null;
  /** Whether another season is coming, as of the last refresh. Null until it's worked out. */
  renewal: Renewal | null;
  refreshedAt: string;
}

export interface MovieSummary {
  tmdbId: number;
  region: string;
  theatrical: string | null;
  digital: string | null;
  physical: string | null;
  runtime: number | null;
  genres: string[];
  overview: string | null;
  backdropPath: string | null;
  refreshedAt: string;
}

type ShowRow = {
  tmdb_id: number;
  status: string | null;
  next_air_date: string | null;
  season_count: number | null;
  backdrop_path: string | null;
  overview: string | null;
  genres: string | null;
  tvmaze_id: number | null;
  renewal: string | null;
  refreshed_at: string;
};

type EpisodeRow = {
  show_id: number;
  season: number;
  episode: number;
  name: string | null;
  air_date: string | null;
  air_stamp: string | null;
  episode_type: string | null;
  runtime: number | null;
};

type MovieRow = {
  tmdb_id: number;
  region: string;
  theatrical: string | null;
  digital: string | null;
  physical: string | null;
  runtime: number | null;
  genres: string | null;
  overview: string | null;
  backdrop_path: string | null;
  refreshed_at: string;
};

const toEpisode = (r: EpisodeRow): CatalogEpisode => ({
  showId: r.show_id,
  season: r.season,
  episode: r.episode,
  name: r.name,
  airDate: r.air_date,
  airStamp: r.air_stamp,
  episodeType: r.episode_type,
  runtime: r.runtime,
});

export async function saveShow(db: SQLiteDatabase, show: ShowSummary, episodes: readonly CatalogEpisode[]): Promise<void> {
  await inTransaction(db, async (txn) => {
    await txn.runAsync(
      `INSERT OR REPLACE INTO show_cache (tmdb_id, status, next_air_date, season_count, backdrop_path, overview, genres, tvmaze_id, renewal, refreshed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      show.tmdbId,
      show.status,
      show.nextAirDate,
      show.seasonCount,
      show.backdropPath,
      show.overview,
      JSON.stringify(show.genres),
      show.tvmazeId,
      show.renewal ? JSON.stringify(show.renewal) : null,
      show.refreshedAt,
    );
    await txn.runAsync('DELETE FROM episode_cache WHERE show_id = ?', show.tmdbId);
    const stmt = await txn.prepareAsync(
      'INSERT INTO episode_cache (show_id, season, episode, name, air_date, air_stamp, episode_type, runtime) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    try {
      for (const e of episodes) {
        await stmt.executeAsync([show.tmdbId, e.season, e.episode, e.name, e.airDate, e.airStamp, e.episodeType, e.runtime]);
      }
    } finally {
      await stmt.finalizeAsync();
    }
  });
}

function parseRenewal(raw: string | null): Renewal | null {
  try {
    return raw ? (JSON.parse(raw) as Renewal) : null;
  } catch {
    return null;
  }
}

export async function getShow(db: SQLiteDatabase, tmdbId: number): Promise<ShowSummary | null> {
  const r = await db.getFirstAsync<ShowRow>('SELECT * FROM show_cache WHERE tmdb_id = ?', tmdbId);
  if (!r) return null;
  return {
    tmdbId: r.tmdb_id,
    status: r.status,
    nextAirDate: r.next_air_date,
    seasonCount: r.season_count,
    backdropPath: r.backdrop_path,
    overview: r.overview,
    genres: r.genres ? (JSON.parse(r.genres) as string[]) : [],
    tvmazeId: r.tvmaze_id,
    renewal: parseRenewal(r.renewal),
    refreshedAt: r.refreshed_at,
  };
}

export async function getEpisodes(db: SQLiteDatabase, showId: number): Promise<CatalogEpisode[]> {
  const rows = await db.getAllAsync<EpisodeRow>(
    'SELECT * FROM episode_cache WHERE show_id = ? ORDER BY season, episode',
    showId,
  );
  return rows.map(toEpisode);
}

/** Episodes of every cached show, grouped by show. */
export async function allEpisodes(db: SQLiteDatabase): Promise<Map<number, CatalogEpisode[]>> {
  const rows = await db.getAllAsync<EpisodeRow>('SELECT * FROM episode_cache ORDER BY show_id, season, episode');
  const map = new Map<number, CatalogEpisode[]>();
  for (const r of rows) {
    let list = map.get(r.show_id);
    if (!list) map.set(r.show_id, (list = []));
    list.push(toEpisode(r));
  }
  return map;
}

export interface UpcomingEpisode extends CatalogEpisode {
  /** The local date it airs on (`airDay`). */
  day: string;
  showName: string;
  posterPath: string | null;
  remind: boolean;
}

/** Dated episodes of shows being watched or planned airing locally from `from` to `to` inclusive, in airing order. */
export async function upcomingEpisodes(db: SQLiteDatabase, from: string, to: string): Promise<UpcomingEpisode[]> {
  // An air time moves an episode at most a day from TMDB's date, so look a day further each way.
  const rows = await db.getAllAsync<EpisodeRow & { show_name: string; poster_path: string | null; remind: number }>(
    `SELECT e.*, t.name AS show_name, t.poster_path, t.remind
     FROM episode_cache e
     JOIN titles t ON t.type = 'tv' AND t.tmdb_id = e.show_id
     WHERE t.deleted = 0 AND t.state IN ('watching', 'planned') AND e.season > 0
       AND e.air_date >= ? AND e.air_date <= ?
     ORDER BY e.air_date, t.name, e.season, e.episode`,
    addDays(from, -1),
    addDays(to, 1),
  );
  const out: UpcomingEpisode[] = [];
  for (const r of rows) {
    const e = toEpisode(r);
    const day = airDay(e);
    if (day && day >= from && day <= to) {
      out.push({ ...e, day, showName: r.show_name, posterPath: r.poster_path, remind: r.remind === 1 });
    }
  }
  return out.sort(
    (a, b) => compareAir(a, b) || a.showName.localeCompare(b.showName) || a.season - b.season || a.episode - b.episode,
  );
}

export interface ConfirmedShow {
  showId: number;
  name: string;
  posterPath: string | null;
  remind: boolean;
  season: number;
  /** When the season premieres, or null while it has no date. */
  date: string | null;
}

/** Shows being watched or planned with another season confirmed, as of their last refresh. */
export async function confirmedShows(db: SQLiteDatabase): Promise<ConfirmedShow[]> {
  const rows = await db.getAllAsync<{ tmdb_id: number; name: string; poster_path: string | null; remind: number; renewal: string }>(
    `SELECT t.tmdb_id, t.name, t.poster_path, t.remind, s.renewal
     FROM titles t JOIN show_cache s ON s.tmdb_id = t.tmdb_id
     WHERE t.type = 'tv' AND t.deleted = 0 AND t.state IN ('watching', 'planned') AND s.renewal IS NOT NULL`,
  );
  const out: ConfirmedShow[] = [];
  for (const r of rows) {
    const renewal = parseRenewal(r.renewal);
    if (renewal?.kind === 'confirmed') {
      out.push({ showId: r.tmdb_id, name: r.name, posterPath: r.poster_path, remind: r.remind === 1, season: renewal.season, date: renewal.date });
    }
  }
  return out.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.name.localeCompare(b.name));
}

export async function saveMovie(db: SQLiteDatabase, m: MovieSummary): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO movie_cache (tmdb_id, region, theatrical, digital, physical, runtime, genres, overview, backdrop_path, refreshed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.tmdbId,
    m.region,
    m.theatrical,
    m.digital,
    m.physical,
    m.runtime,
    JSON.stringify(m.genres),
    m.overview,
    m.backdropPath,
    m.refreshedAt,
  );
}

export async function getMovie(db: SQLiteDatabase, tmdbId: number): Promise<MovieSummary | null> {
  const r = await db.getFirstAsync<MovieRow>('SELECT * FROM movie_cache WHERE tmdb_id = ?', tmdbId);
  if (!r) return null;
  return {
    tmdbId: r.tmdb_id,
    region: r.region,
    theatrical: r.theatrical,
    digital: r.digital,
    physical: r.physical,
    runtime: r.runtime,
    genres: r.genres ? (JSON.parse(r.genres) as string[]) : [],
    overview: r.overview,
    backdropPath: r.backdrop_path,
    refreshedAt: r.refreshed_at,
  };
}

export interface UpcomingMovie {
  tmdbId: number;
  name: string;
  posterPath: string | null;
  remind: boolean;
  kind: 'digital' | 'theatrical';
  date: string;
}

/** Theatrical and digital release dates for movies still on the watchlist. */
export async function upcomingMovies(db: SQLiteDatabase, from: string, to: string): Promise<UpcomingMovie[]> {
  const rows = await db.getAllAsync<{
    tmdb_id: number;
    name: string;
    poster_path: string | null;
    remind: number;
    theatrical: string | null;
    digital: string | null;
  }>(
    `SELECT t.tmdb_id, t.name, t.poster_path, t.remind, m.theatrical, m.digital
     FROM titles t JOIN movie_cache m ON m.tmdb_id = t.tmdb_id
     WHERE t.type = 'movie' AND t.deleted = 0 AND t.state IN ('planned', 'watching')`,
  );
  const out: UpcomingMovie[] = [];
  for (const r of rows) {
    for (const kind of ['theatrical', 'digital'] as const) {
      const date = r[kind];
      if (date && date >= from && date <= to) {
        out.push({ tmdbId: r.tmdb_id, name: r.name, posterPath: r.poster_path, remind: r.remind === 1, kind, date });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

/** Tracked titles whose cache is missing or older than `before`. */
export async function staleTitles(
  db: SQLiteDatabase,
  before: string,
  region: string,
): Promise<{ type: 'tv' | 'movie'; tmdbId: number }[]> {
  const shows = await db.getAllAsync<{ tmdb_id: number }>(
    `SELECT t.tmdb_id FROM titles t LEFT JOIN show_cache s ON s.tmdb_id = t.tmdb_id
     WHERE t.type = 'tv' AND t.deleted = 0 AND t.state != 'dropped' AND (s.refreshed_at IS NULL OR s.refreshed_at < ?)`,
    before,
  );
  const movies = await db.getAllAsync<{ tmdb_id: number }>(
    `SELECT t.tmdb_id FROM titles t LEFT JOIN movie_cache m ON m.tmdb_id = t.tmdb_id
     WHERE t.type = 'movie' AND t.deleted = 0
       AND (
         (t.state IN ('planned', 'watching') AND (m.refreshed_at IS NULL OR m.refreshed_at < ? OR m.region != ?))
         OR (t.state = 'completed' AND (m.refreshed_at IS NULL OR m.genres IS NULL OR m.refreshed_at < ?))
       )`,
    before,
    region,
    // Watched movies are only fetched for their runtime and genres, so a stale cache that has them is fine.
    '',
  );
  return [
    ...shows.map((r) => ({ type: 'tv' as const, tmdbId: r.tmdb_id })),
    ...movies.map((r) => ({ type: 'movie' as const, tmdbId: r.tmdb_id })),
  ];
}
