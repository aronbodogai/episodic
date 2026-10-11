import { normalizeDate } from './dates';
import type { Library, TitleState } from './types';

type Cell = string | number | null | undefined;

function escapeCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with CRLF line endings. */
export function toCsv(rows: Cell[][]): string {
  return rows.map((row) => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}

/** Parses CSV with quoted fields, escaped quotes, CRLF or LF, and an optional BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}

/** Spreadsheet apps run cells that start with these characters as formulas. */
function spreadsheetSafe(value: string): string {
  return /^[=+\-@]/.test(value) && Number.isNaN(Number(value)) ? `'${value}` : value;
}

export function spreadsheetCsv(library: Library): string {
  const names = new Map(library.titles.filter((t) => t.type === 'tv').map((t) => [t.tmdbId, t.name]));
  const rows: Cell[][] = [
    ['Kind', 'Type', 'TMDB ID', 'IMDb ID', 'Title', 'Year', 'State', 'Season', 'Episode', 'Watched', 'Rating'],
  ];
  for (const t of library.titles) {
    if (t.deleted) continue;
    rows.push(['title', t.type, t.tmdbId, t.imdbId, spreadsheetSafe(t.name), t.year, t.state, null, null, t.watchedAt, t.rating]);
  }
  const episodes = library.episodes
    .filter((e) => !e.deleted)
    .sort((a, b) => a.showId - b.showId || a.season - b.season || a.episode - b.episode);
  for (const e of episodes) {
    rows.push([
      'episode',
      'tv',
      e.showId,
      null,
      spreadsheetSafe(names.get(e.showId) ?? ''),
      null,
      null,
      e.season,
      e.episode,
      e.watchedAt.slice(0, 10),
      null,
    ]);
  }
  return '﻿' + toCsv(rows);
}

/** Columns Letterboxd's importer reads: https://letterboxd.com/about/importing-data/ */
export function letterboxdCsv(library: Library): string {
  const rows: Cell[][] = [['tmdbID', 'imdbID', 'Title', 'Year', 'WatchedDate', 'Rating']];
  for (const t of library.titles) {
    if (t.deleted || t.type !== 'movie') continue;
    if (t.state !== 'completed' && !t.watchedAt) continue;
    rows.push([t.tmdbId, t.imdbId, t.name, t.year, t.watchedAt, t.rating]);
  }
  return toCsv(rows);
}

export type ExternalSource = 'letterboxd' | 'imdb' | 'tvtime';

/** One row from another app's export, before it's matched to TMDB. */
export interface ExternalWatch {
  source: ExternalSource;
  kind: 'movie' | 'tv';
  tmdbId: number | null;
  imdbId: string | null;
  title: string | null;
  year: number | null;
  watchedDate: string | null;
  /** Half stars, 0.5 to 5. */
  rating: number | null;
  /** Where the other app had it, when it says. */
  state?: TitleState;
}

function columnFinder(header: string[]) {
  const lower = header.map((h) => h.trim().toLowerCase());
  return (...names: string[]) => {
    for (const n of names) {
      const i = lower.indexOf(n.toLowerCase());
      if (i >= 0) return i;
    }
    return -1;
  };
}

export function detectCsvSource(header: string[]): 'letterboxd' | 'imdb' | null {
  const col = columnFinder(header);
  if (col('const') >= 0 && col('your rating') >= 0) return 'imdb';
  const hasTitle = col('title', 'name') >= 0;
  const hasLetterboxdColumn = col('letterboxd uri', 'letterboxduri', 'watcheddate', 'watched date', 'tmdbid', 'imdbid') >= 0;
  return hasTitle || hasLetterboxdColumn ? 'letterboxd' : null;
}

function halfStars(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(5, Math.max(0.5, Math.round(value * 2) / 2));
}

function imdbKind(titleType: string): 'movie' | 'tv' | null {
  const t = titleType.trim().toLowerCase().replace(/\s+/g, '');
  if (['tvseries', 'tvminiseries'].includes(t)) return 'tv';
  if (['movie', 'tvmovie', 'short', 'video', 'tvspecial', 'tvshort'].includes(t)) return 'movie';
  return null;
}

/** Reads a Letterboxd export or import file, or an IMDb ratings export. */
export function parseExternalCsv(text: string): { source: 'letterboxd' | 'imdb'; rows: ExternalWatch[]; skipped: number } {
  const [header, ...body] = parseCsv(text);
  const source = header ? detectCsvSource(header) : null;
  if (!header || !source) {
    throw new Error("This CSV isn't a Letterboxd or IMDb export.");
  }
  const col = columnFinder(header);
  const get = (row: string[], i: number) => (i >= 0 ? (row[i] ?? '').trim() : '');
  const rows: ExternalWatch[] = [];
  let skipped = 0;

  if (source === 'imdb') {
    const cConst = col('const');
    const cRating = col('your rating');
    const cDate = col('date rated');
    const cTitle = col('title');
    const cYear = col('year');
    const cType = col('title type');
    for (const row of body) {
      const imdbId = get(row, cConst);
      const kind = cType >= 0 ? imdbKind(get(row, cType)) : 'movie';
      if (!/^tt\d+$/.test(imdbId) || !kind) {
        skipped++;
        continue;
      }
      rows.push({
        source,
        kind,
        tmdbId: null,
        imdbId,
        title: get(row, cTitle) || null,
        year: Number(get(row, cYear)) || null,
        watchedDate: normalizeDate(get(row, cDate)),
        rating: halfStars(Number(get(row, cRating)) / 2),
      });
    }
  } else {
    const cTmdb = col('tmdbid');
    const cImdb = col('imdbid');
    const cTitle = col('title', 'name');
    const cYear = col('year');
    const cWatched = col('watcheddate', 'watched date', 'date');
    const cRating = col('rating');
    const cRating10 = col('rating10');
    for (const row of body) {
      const tmdbId = Number(get(row, cTmdb)) || null;
      const imdbRaw = get(row, cImdb);
      const imdbId = /^tt\d+$/.test(imdbRaw) ? imdbRaw : null;
      const title = get(row, cTitle) || null;
      if (!tmdbId && !imdbId && !title) {
        skipped++;
        continue;
      }
      const rating10 = Number(get(row, cRating10));
      rows.push({
        source,
        kind: 'movie',
        tmdbId,
        imdbId,
        title,
        year: Number(get(row, cYear)) || null,
        watchedDate: normalizeDate(get(row, cWatched)),
        rating: halfStars(Number(get(row, cRating))) ?? halfStars(rating10 / 2),
      });
    }
  }
  return { source, rows, skipped };
}
