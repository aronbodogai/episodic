import type { SQLiteDatabase } from 'expo-sqlite';

import { BackupError, parseBackup } from '@/core/backup';
import { parseExternalCsv, type ExternalSource, type ExternalWatch } from '@/core/csv';
import { yearOf } from '@/core/dates';
import { applyExternalEpisodes, applyExternalTitles, pickMatch, type MatchCandidate } from '@/core/importing';
import { mergeLibraries, replaceLibrary } from '@/core/merge';
import {
  isTvTimeFile,
  mapSeasonEpisodes,
  parseTvTime,
  splitShowName,
  type EpisodeLookup,
  type EpisodeTarget,
  type TvTimeEpisode,
  type TvTimeMovie,
  type TvTimeShow,
} from '@/core/tvtime';
import type { Library, TrackedTitle } from '@/core/types';
import { loadLibrary, nowIso, writeLibrary } from '@/data/library';
import { mapLimit, tmdb, TmdbError } from '@/tmdb/client';
import type { TmdbSearchResult } from '@/tmdb/types';

/** A watched episode from another app. `showId: null` belongs to whichever show its row matches. */
export interface ImportedEpisode {
  showId: number | null;
  season: number;
  episode: number;
  watchedAt: string;
}

export interface ResolvedRow {
  row: ExternalWatch;
  match: MatchCandidate | null;
  options: MatchCandidate[];
  /** Matched on the title alone, with nothing to confirm it: worth a look. */
  guessed?: boolean;
  /** Shows only: watched episodes, in TMDB's numbering. */
  episodes?: ImportedEpisode[];
}

export type ImportPreview =
  | { kind: 'backup'; fileName: string; library: Library; skipped: number }
  | { kind: 'external'; fileName: string; source: ExternalSource; rows: ResolvedRow[]; skipped: number };

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
  /** Watched episodes added, for imports that have them. */
  episodes?: number;
}

export interface ImportProgress {
  step: 'shows' | 'episodes' | 'movies';
  done: number;
  total: number;
}

function candidate(r: TmdbSearchResult): MatchCandidate {
  return {
    tmdbId: r.id,
    title: r.title ?? r.name ?? '',
    year: yearOf(r.release_date ?? r.first_air_date),
    posterPath: r.poster_path,
    originalTitle: r.original_title ?? r.original_name,
    popularity: r.popularity,
  };
}

async function resolve(row: ExternalWatch): Promise<ResolvedRow> {
  if (row.tmdbId) {
    const match = { tmdbId: row.tmdbId, title: row.title ?? `TMDB ${row.tmdbId}`, year: row.year, posterPath: null };
    return { row, match, options: [match] };
  }
  try {
    if (row.imdbId) {
      const found = await tmdb.findByImdb(row.imdbId);
      const hit = (row.kind === 'tv' ? found.tv_results : found.movie_results)[0];
      if (hit) return { row, match: candidate(hit), options: [candidate(hit)] };
    }
    if (!row.title) return { row, match: null, options: [] };
    const search = row.kind === 'tv' ? await tmdb.searchTv(row.title) : await tmdb.searchMovie(row.title);
    return { row, ...pickMatch(row, search.results.map(candidate)) };
  } catch {
    return { row, match: null, options: [] };
  }
}

/**
 * A TMDB call where finding nothing is an answer. Being offline, rate limited past the retries,
 * or having the token rejected stops the import instead: otherwise titles would quietly come back unmatched.
 */
async function soft<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (e) {
    if (e instanceof TmdbError && [0, 401, 429].includes(e.status)) throw e;
    return null;
  }
}

function tvTimeRow(kind: 'tv' | 'movie', fields: Pick<ExternalWatch, 'title' | 'year' | 'watchedDate' | 'state'>): ExternalWatch {
  return { source: 'tvtime', kind, tmdbId: null, imdbId: null, rating: null, ...fields };
}

/** `byId` when TMDB links the show's TheTVDB ID; otherwise the match is only a title search's. */
async function resolveTvTimeShow(show: TvTimeShow): Promise<Pick<ResolvedRow, 'match' | 'options'> & { byId: boolean }> {
  const hit = (await soft(() => tmdb.findByTvdb(show.tvdbId)))?.tv_results[0];
  if (hit) return { match: candidate(hit), options: [candidate(hit)], byId: true };
  const { title, year } = splitShowName(show.name);
  const search = title ? await soft(() => tmdb.searchTv(title)) : null;
  return { ...(search ? pickMatch({ title, year }, search.results.map(candidate)) : { match: null, options: [] }), byId: false };
}

async function resolveTvTimeMovie(movie: TvTimeMovie): Promise<Pick<ResolvedRow, 'match' | 'options' | 'guessed'>> {
  let search = await soft(() => tmdb.searchMovie(movie.name, movie.year));
  // TV Time's year can be another country's release.
  if (movie.year && search?.results.length === 0) search = await soft(() => tmdb.searchMovie(movie.name));
  if (!search) return { match: null, options: [] };
  return pickMatch({ title: movie.name, year: movie.year }, search.results.map(candidate), { guess: true });
}

const lookupEpisode: EpisodeLookup = async (tvdbId) => {
  const hit = (await soft(() => tmdb.findByTvdb(tvdbId)))?.tv_episode_results?.[0];
  return hit ? { showId: hit.show_id, season: hit.season_number, episode: hit.episode_number } : null;
};

/** TV Time's export: shows by TheTVDB ID, then their episodes a season at a time, then movies by name. */
async function prepareTvTime(
  fileName: string,
  files: readonly { name: string; text: string }[],
  onProgress?: (p: ImportProgress) => void,
): Promise<ImportPreview> {
  const data = parseTvTime(files);
  if (data.shows.length === 0 && data.movies.length === 0) {
    throw new BackupError('This TV Time export has no shows or movies in it.');
  }
  const counter = (step: ImportProgress['step'], total: number) => {
    let done = 0;
    onProgress?.({ step, done, total });
    return () => onProgress?.({ step, done: ++done, total });
  };

  let tick = counter('shows', data.shows.length);
  const showMatches = await mapLimit(data.shows, 4, async (show) => {
    const resolved = await resolveTvTimeShow(show);
    tick();
    return resolved;
  });
  const matchByTvdb = new Map(data.shows.map((s, i) => [s.tvdbId, showMatches[i].match?.tmdbId ?? null]));

  const byShow = new Map<number, TvTimeEpisode[]>();
  const seasons = new Map<string, TvTimeEpisode[]>();
  for (const e of data.episodes) {
    const key = `${e.showTvdbId}:${e.season}`;
    if (!byShow.has(e.showTvdbId)) byShow.set(e.showTvdbId, []);
    if (!seasons.has(key)) seasons.set(key, []);
    byShow.get(e.showTvdbId)!.push(e);
    seasons.get(key)!.push(e);
  }
  tick = counter('episodes', seasons.size);
  const targets = new Map<number, EpisodeTarget>();
  await mapLimit([...seasons.values()], 4, async (episodes) => {
    const mapped = await mapSeasonEpisodes(episodes, matchByTvdb.get(episodes[0].showTvdbId) ?? null, lookupEpisode);
    for (const [id, target] of mapped) targets.set(id, target);
    tick();
  });

  // Episodes TMDB files under another show, like The Haunting's two series, bring that show along.
  const rows: ResolvedRow[] = [];
  const elsewhere = new Map<number, { show: TvTimeShow; episodes: ImportedEpisode[] }>();
  data.shows.forEach((show, i) => {
    const { match, options, byId } = showMatches[i];
    const watched = byShow.get(show.tvdbId) ?? [];
    const own: ImportedEpisode[] = [];
    for (const e of watched) {
      const t = targets.get(e.tvdbId) ?? { showId: match?.tmdbId ?? null, season: e.season, episode: e.episode };
      const episode = { showId: t.showId, season: t.season, episode: t.episode, watchedAt: e.watchedAt };
      if (t.showId === null || t.showId === match?.tmdbId) own.push(episode);
      else {
        const other = elsewhere.get(t.showId) ?? { show, episodes: [] };
        other.episodes.push(episode);
        elsewhere.set(t.showId, other);
      }
    }
    // A show TMDB doesn't know by ID, whose episodes all went to other shows, is fully covered by those.
    // A title search's match for it would be another show with that name (The Haunting, India, 2023).
    if (!byId && watched.length > 0 && own.length === 0) return;
    rows.push({ row: tvTimeRow('tv', { title: show.name, year: null, watchedDate: null, state: show.state }), match, options, episodes: own });
  });
  for (const [showId, { show, episodes }] of elsewhere) {
    const existing = rows.find((r) => r.row.kind === 'tv' && r.match?.tmdbId === showId);
    if (existing) {
      existing.episodes = [...(existing.episodes ?? []), ...episodes];
      continue;
    }
    const details = await soft(() => tmdb.tvDetails(showId));
    const match: MatchCandidate = {
      tmdbId: showId,
      title: details?.name ?? show.name,
      year: yearOf(details?.first_air_date),
      posterPath: details?.poster_path ?? null,
    };
    rows.push({ row: tvTimeRow('tv', { title: show.name, year: null, watchedDate: null, state: show.state }), match, options: [match], episodes });
  }

  tick = counter('movies', data.movies.length);
  const movieMatches = await mapLimit(data.movies, 4, async (movie) => {
    const resolved = await resolveTvTimeMovie(movie);
    tick();
    return resolved;
  });
  // Two movies with one name and no year are different films (Beauty and the Beast, 1991 and 2017),
  // so a guess would make them the same one.
  const namesakes = new Map<string, number>();
  for (const m of data.movies) if (!m.year) namesakes.set(m.name, (namesakes.get(m.name) ?? 0) + 1);
  data.movies.forEach((movie, i) => {
    const resolved = movieMatches[i];
    const ambiguous = resolved.guessed && (namesakes.get(movie.name) ?? 0) > 1;
    rows.push({
      row: tvTimeRow('movie', { title: movie.name, year: movie.year, watchedDate: movie.watchedDate, state: movie.state }),
      ...(ambiguous ? { match: null, options: resolved.options } : resolved),
    });
  });

  return { kind: 'external', fileName, source: 'tvtime', rows, skipped: 0 };
}

/**
 * Reads a backup, another app's CSV, or TV Time's export, and matches everything to TMDB, ready for review.
 * A TV Time export is several files; the others are one.
 */
export async function prepareImport(
  input: { name: string; files: readonly { name: string; text: string }[] },
  onProgress?: (p: ImportProgress) => void,
): Promise<ImportPreview> {
  const tvTime = input.files.filter((f) => isTvTimeFile(f.name));
  if (tvTime.length > 0) return prepareTvTime(input.name, tvTime, onProgress);
  if (input.files.length !== 1) {
    throw new BackupError('Choose one file, or the TV Time files tracking-prod-records-v2.csv and tracking-prod-records.csv.');
  }
  const file = input.files[0];
  const trimmed = file.text.trimStart();
  if (trimmed.startsWith('{')) {
    const { backup, skipped } = parseBackup(file.text);
    return { kind: 'backup', fileName: file.name, library: { titles: backup.titles, episodes: backup.episodes }, skipped };
  }
  let parsed: ReturnType<typeof parseExternalCsv>;
  try {
    parsed = parseExternalCsv(file.text);
  } catch (e) {
    throw new BackupError(e instanceof Error ? e.message : "This file can't be imported.");
  }
  const rows = await mapLimit(parsed.rows, 4, resolve);
  return { kind: 'external', fileName: file.name, source: parsed.source, rows, skipped: parsed.skipped };
}

function toTitle(r: ResolvedRow, match: MatchCandidate, now: string): TrackedTitle {
  // Without a status from the other app, a rating or a watch date means it was watched.
  const state = r.row.state ?? (r.row.kind === 'movie' ? 'completed' : 'watching');
  return {
    type: r.row.kind,
    tmdbId: match.tmdbId,
    imdbId: r.row.imdbId,
    name: match.title,
    posterPath: match.posterPath,
    year: match.year ?? r.row.year,
    state,
    remind: r.row.kind === 'tv' && (state === 'watching' || state === 'planned'),
    rating: r.row.rating,
    watchedAt: r.row.kind === 'movie' ? r.row.watchedDate : null,
    addedAt: now,
    updatedAt: now,
    deleted: false,
  };
}

/** The match the person chose for row `i` (null to skip it), or the one found. */
export function chosenMatch(
  preview: Extract<ImportPreview, { kind: 'external' }>,
  i: number,
  choices?: ReadonlyMap<number, MatchCandidate | null>,
): MatchCandidate | null {
  return choices?.has(i) ? choices.get(i)! : preview.rows[i].match;
}

/**
 * Applies a reviewed import. Backups merge with the sync rules (or replace everything);
 * other apps' files only add titles and watched episodes, and fill gaps.
 */
export async function applyImport(
  db: SQLiteDatabase,
  preview: ImportPreview,
  options: { mode: 'merge' | 'replace'; choices?: ReadonlyMap<number, MatchCandidate | null> },
): Promise<ImportResult> {
  const local = await loadLibrary(db);
  const now = nowIso();

  if (preview.kind === 'backup') {
    if (options.mode === 'replace') {
      await writeLibrary(db, replaceLibrary(local, preview.library, now));
      return { added: preview.library.titles.length, updated: 0, unchanged: 0 };
    }
    const merged = mergeLibraries(local, preview.library);
    await writeLibrary(db, merged.library);
    const { titles: t, episodes: e } = merged.received;
    const added = t.added + e.added;
    const updated = t.updated + t.removed + e.updated + e.removed;
    const total = preview.library.titles.length + preview.library.episodes.length;
    return { added, updated, unchanged: Math.max(0, total - added - updated) };
  }

  const picked = preview.rows.flatMap((r, i) => {
    const match = chosenMatch(preview, i, options.choices);
    return match ? [{ r, match }] : [];
  });
  const titles = applyExternalTitles(
    local,
    picked.map(({ r, match }) => toTitle(r, match, now)),
    now,
  );
  const episodes = applyExternalEpisodes(
    local,
    picked.flatMap(({ r, match }) => (r.episodes ?? []).map((e) => ({ ...e, showId: e.showId ?? match.tmdbId }))),
    now,
  );
  // Only what changed: rewriting the rest would mark the whole library for another cloud upload.
  await writeLibrary(db, { titles: titles.changes, episodes: episodes.changes });
  const hasEpisodes = preview.rows.some((r) => r.episodes?.length);
  return {
    added: titles.added,
    updated: titles.updated,
    unchanged: titles.unchanged,
    ...(hasEpisodes ? { episodes: episodes.added } : {}),
  };
}
