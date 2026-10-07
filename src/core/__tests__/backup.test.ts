import { BackupError, buildBackup, parseBackup, serializeBackup } from '../backup';
import { title, watched } from './fixtures';

const meta = { exportedAt: '2026-10-04T09:12:00.000Z', region: 'DE', app: '1.0.0' };

describe('backup files', () => {
  it('round-trips a library', () => {
    const library = {
      titles: [title(), title({ type: 'movie', tmdbId: 99, name: 'Copper Valley', rating: 4.5, watchedAt: '2026-08-15' })],
      episodes: [watched(2, 4)],
    };
    const { backup, skipped } = parseBackup(serializeBackup(buildBackup(library, meta)));
    expect(skipped).toBe(0);
    expect(backup.titles).toEqual(library.titles);
    expect(backup.episodes).toEqual(library.episodes);
    expect(backup.region).toBe('DE');
  });

  it('drops history when asked', () => {
    const library = { titles: [title({ type: 'movie', rating: 4, watchedAt: '2026-08-15' })], episodes: [watched(1, 1)] };
    const backup = buildBackup(library, { ...meta, include: { shows: true, movies: true, history: false } });
    expect(backup.episodes).toEqual([]);
    expect(backup.titles[0].rating).toBeNull();
  });

  it('skips broken entries and keeps the rest', () => {
    const text = JSON.stringify({
      format: 'episodic-backup',
      version: 1,
      titles: [{ type: 'tv', tmdbId: 5, name: 'Saltmarsh' }, { type: 'book', tmdbId: 6, name: 'Nope' }],
      episodes: [{ showId: 5, season: 1, episode: 2 }, { showId: 'x' }],
    });
    const { backup, skipped } = parseBackup(text);
    expect(backup.titles).toHaveLength(1);
    expect(backup.titles[0].state).toBe('planned');
    expect(backup.episodes).toHaveLength(1);
    expect(skipped).toBe(2);
  });

  it('counts times more than a day ahead as now, so they cannot beat later edits', () => {
    const now = Date.parse('2026-10-07T12:00:00.000Z');
    const text = JSON.stringify({
      format: 'episodic-backup',
      version: 1,
      exportedAt: '9999-12-31T23:59:59.999Z',
      titles: [
        { type: 'tv', tmdbId: 5, name: 'Saltmarsh', deleted: true, updatedAt: '9999-12-31T23:59:59.999Z' },
        { type: 'tv', tmdbId: 6, name: 'Tidewater', updatedAt: '2026-10-08T06:00:00.000Z' },
        { type: 'tv', tmdbId: 7, name: 'Fogline' },
      ],
      episodes: [{ showId: 5, season: 1, episode: 2, deleted: true, updatedAt: '3000-01-01T00:00:00.000Z' }],
    });
    const { backup } = parseBackup(text, now);
    expect(backup.exportedAt).toBe('2026-10-07T12:00:00.000Z');
    expect(backup.titles.map((t) => t.updatedAt)).toEqual([
      '2026-10-07T12:00:00.000Z',
      // A clock a few hours ahead is left alone.
      '2026-10-08T06:00:00.000Z',
      '2026-10-07T12:00:00.000Z',
    ]);
    expect(backup.episodes[0].updatedAt).toBe('2026-10-07T12:00:00.000Z');
  });

  it('explains files it cannot read', () => {
    expect(() => parseBackup('not json')).toThrow(BackupError);
    expect(() => parseBackup('{"format":"other"}')).toThrow("isn't an Episodic backup");
    expect(() => parseBackup('{"format":"episodic-backup","version":9}')).toThrow('newer version');
  });
});
