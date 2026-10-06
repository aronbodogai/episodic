import { letterboxdCsv, parseCsv, parseExternalCsv, spreadsheetCsv, toCsv } from '../csv';
import { title, watched } from './fixtures';

describe('csv', () => {
  it('escapes and parses quotes, commas and line breaks', () => {
    const rows = [['a', 'b,c', 'say "hi"', 'two\nlines']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('handles a BOM and LF line endings', () => {
    expect(parseCsv('﻿x,y\n1,2\n')).toEqual([['x', 'y'], ['1', '2']]);
  });

  it('writes Letterboxd columns for watched movies only', () => {
    const csv = letterboxdCsv({
      titles: [
        title({ type: 'movie', tmdbId: 99, imdbId: 'tt0000099', name: 'Copper Valley', year: 2026, state: 'completed', watchedAt: '2026-08-15', rating: 4.5 }),
        title({ type: 'movie', tmdbId: 100, name: 'Unwatched', state: 'planned' }),
        title({ type: 'tv' }),
      ],
      episodes: [],
    });
    expect(parseCsv(csv)).toEqual([
      ['tmdbID', 'imdbID', 'Title', 'Year', 'WatchedDate', 'Rating'],
      ['99', 'tt0000099', 'Copper Valley', '2026', '2026-08-15', '4.5'],
    ]);
  });

  it('defuses spreadsheet formulas in titles', () => {
    const csv = spreadsheetCsv({ titles: [title({ name: '=HYPERLINK("x")' })], episodes: [watched(1, 1)] });
    expect(csv).toContain(`'=HYPERLINK`);
    expect(csv).toContain('episode,tv,1');
  });

  it('reads a Letterboxd diary export', () => {
    const text = 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2026-08-16,Copper Valley,2026,https://boxd.it/x,4.5,,,2026-08-15\n';
    const { source, rows } = parseExternalCsv(text);
    expect(source).toBe('letterboxd');
    expect(rows[0]).toMatchObject({ title: 'Copper Valley', year: 2026, watchedDate: '2026-08-15', rating: 4.5, kind: 'movie' });
  });

  it('reads an IMDb ratings export and skips episodes', () => {
    const text = [
      'Const,Your Rating,Date Rated,Title,URL,Title Type,IMDb Rating,Runtime (mins),Year',
      'tt0000099,9,2026-08-15,Copper Valley,https://imdb.com/title/tt0000099,Movie,7.9,118,2026',
      'tt0000100,8,2026-08-10,Night Ferry,https://imdb.com/title/tt0000100,TV Series,8.1,50,2024',
      'tt0000101,7,2026-08-11,Pilot,https://imdb.com/title/tt0000101,TV Episode,7.5,50,2024',
    ].join('\r\n');
    const { source, rows, skipped } = parseExternalCsv(text);
    expect(source).toBe('imdb');
    expect(rows.map((r) => [r.imdbId, r.kind, r.rating])).toEqual([
      ['tt0000099', 'movie', 4.5],
      ['tt0000100', 'tv', 4],
    ]);
    expect(skipped).toBe(1);
  });
});
