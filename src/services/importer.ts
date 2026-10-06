import type { SQLiteDatabase } from 'expo-sqlite';

import { BackupError, parseBackup } from '@/core/backup';
import { parseExternalCsv, type ExternalSource, type ExternalWatch } from '@/core/csv';
import { yearOf } from '@/core/dates';
import { applyExternalTitles, pickMatch, type MatchCandidate } from '@/core/importing';
import { mergeLibraries, replaceLibrary } from '@/core/merge';
import type { Library, TrackedTitle } from '@/core/types';
import { loadLibrary, nowIso, writeLibrary } from '@/data/library';
import { mapLimit, tmdb } from '@/tmdb/client';
import type { TmdbSearchResult } from '@/tmdb/types';

export interface ResolvedRow {
  row: ExternalWatch;
  match: MatchCandidate | null;
  options: MatchCandidate[];
}

export type ImportPreview =
  | { kind: 'backup'; fileName: string; library: Library; skipped: number }
  | { kind: 'external'; fileName: string; source: ExternalSource; rows: ResolvedRow[]; skipped: number };

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
}

function candidate(r: TmdbSearchResult): MatchCandidate {
  return {
    tmdbId: r.id,
    title: r.title ?? r.name ?? '',
    year: yearOf(r.release_date ?? r.first_air_date),
    posterPath: r.poster_path,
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

/** Reads a backup or another app's CSV and matches every row to TMDB, ready for review. */
export async function prepareImport(file: { name: string; text: string }): Promise<ImportPreview> {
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
  return {
    type: r.row.kind,
    tmdbId: match.tmdbId,
    imdbId: r.row.imdbId,
    name: match.title,
    posterPath: match.posterPath,
    year: match.year ?? r.row.year,
    // A rating or a watch date in another app means it was watched.
    state: r.row.kind === 'movie' ? 'completed' : 'watching',
    remind: r.row.kind === 'tv',
    rating: r.row.rating,
    watchedAt: r.row.kind === 'movie' ? r.row.watchedDate : null,
    addedAt: now,
    updatedAt: now,
    deleted: false,
  };
}

/**
 * Applies a reviewed import. Backups merge with the sync rules (or replace everything);
 * other apps' files only add titles and fill gaps.
 */
export async function applyImport(
  db: SQLiteDatabase,
  preview: ImportPreview,
  options: { mode: 'merge' | 'replace'; choices?: ReadonlyMap<number, MatchCandidate> },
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

  const titles = preview.rows.flatMap((r, i) => {
    const match = options.choices?.get(i) ?? r.match;
    return match ? [toTitle(r, match, now)] : [];
  });
  const result = applyExternalTitles(local, titles, now);
  await writeLibrary(db, result.library);
  return { added: result.added, updated: result.updated, unchanged: result.unchanged };
}
