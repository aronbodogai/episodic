import { episodeRelease, movieRelease, planDigests, wanted, type ReleaseItem } from '../digest';
import { ep } from './fixtures';

const now = new Date(2026, 9, 4, 8, 0); // Sun 4 Oct 2026, 08:00 local

describe('planDigests', () => {
  it('groups releases into one notification per day', () => {
    const items: ReleaseItem[] = [
      episodeRelease('Night Ferry', ep(3, 1, '2026-10-04'))!,
      episodeRelease('Saltmarsh', ep(2, 8, '2026-10-04'))!,
      movieRelease(99, 'Copper Valley', '2026-10-16'),
    ];
    const plans = planDigests(items, { now, hour: 9, minute: 0 });
    expect(plans).toHaveLength(2);
    expect(plans[0]).toMatchObject({ date: '2026-10-04', title: '2 releases today' });
    expect(plans[0].body).toBe('Night Ferry S03E01, Saltmarsh S02E08');
    expect(plans[0].fireAt).toEqual(new Date(2026, 9, 4, 9, 0));
    expect(plans[1]).toMatchObject({ title: 'Copper Valley', body: 'Now out to buy, rent or stream.' });
  });

  it("skips today's digest once its time has passed", () => {
    const later = new Date(2026, 9, 4, 10, 0);
    const plans = planDigests([episodeRelease('Night Ferry', ep(3, 1, '2026-10-04'))!], { now: later, hour: 9, minute: 0 });
    expect(plans).toEqual([]);
  });

  it('stays under the pending limit and the horizon', () => {
    const items = Array.from({ length: 100 }, (_, i) => {
      const d = new Date(2026, 9, 5 + i);
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return movieRelease(i + 1, `Movie ${i}`, date);
    });
    const plans = planDigests(items, { now, hour: 9, minute: 0, horizonDays: 90, maxPending: 60 });
    expect(plans).toHaveLength(60);
    expect(planDigests(items, { now, hour: 9, minute: 0, horizonDays: 10 })).toHaveLength(10);
  });

  it('names premieres and finales', () => {
    const premiere = planDigests([episodeRelease('Night Ferry', ep(3, 1, '2026-10-05'))!], { now, hour: 9, minute: 0 });
    expect(premiere[0].body).toBe('Season premiere S03E01 is out today.');
    const finale = planDigests([episodeRelease('Paper Kings', ep(4, 10, '2026-10-23', 'finale'))!], { now, hour: 9, minute: 0 });
    expect(finale[0].body).toBe('Season finale S04E10 is out today.');
  });
});

describe('wanted', () => {
  it('keeps premieres when only premieres and finales are on', () => {
    const prefs = { episodes: false, premieresFinales: true, movieDigital: false };
    expect(wanted(episodeRelease('A', ep(1, 1, '2026-10-05'))!, prefs)).toBe(true);
    expect(wanted(episodeRelease('A', ep(1, 2, '2026-10-05'))!, prefs)).toBe(false);
    expect(wanted(movieRelease(1, 'M', '2026-10-05'), prefs)).toBe(false);
  });
});
