import type { SQLiteDatabase } from 'expo-sqlite';

import type { MovieFacts, StatsInput } from '@/core/stats';

import { allEpisodes } from './cache';
import { loadLibrary } from './library';

function parseGenres(raw: string | null): string[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}

/** The library and the cached TMDB facts that Time Machine adds up. */
export async function loadStatsInput(db: SQLiteDatabase, today: string): Promise<StatsInput> {
  const library = await loadLibrary(db);
  const episodes = await allEpisodes(db);
  const shows = await db.getAllAsync<{ tmdb_id: number; genres: string | null }>('SELECT tmdb_id, genres FROM show_cache');
  const movieRows = await db.getAllAsync<{ tmdb_id: number; runtime: number | null; genres: string | null }>(
    'SELECT tmdb_id, runtime, genres FROM movie_cache',
  );
  const movies = new Map<number, MovieFacts>(movieRows.map((r) => [r.tmdb_id, { runtime: r.runtime, genres: parseGenres(r.genres) }]));
  return {
    titles: library.titles.filter((t) => !t.deleted),
    watched: library.episodes.filter((e) => !e.deleted),
    episodes,
    showGenres: new Map(shows.map((r) => [r.tmdb_id, parseGenres(r.genres)])),
    movies,
    today,
  };
}
