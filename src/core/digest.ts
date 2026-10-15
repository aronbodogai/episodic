import { airDay } from './airtime';
import { addDays, fromDateString, toDateString } from './dates';
import { formatEpisodeCode } from './progress';
import type { CatalogEpisode } from './types';

/**
 * Plans the on-device reminders: at most one digest notification per day.
 * iOS keeps only the soonest 64 pending local notifications per app,
 * so grouping by day stretches that limit to about two months.
 */

export type ReleaseKind = 'episode' | 'premiere' | 'finale' | 'movie';

export interface ReleaseItem {
  key: string;
  date: string;
  kind: ReleaseKind;
  /** Show or movie name. */
  title: string;
  /** Episode code for episodes, empty for movies. */
  code: string;
}

export interface ReminderPrefs {
  episodes: boolean;
  premieresFinales: boolean;
  movieDigital: boolean;
}

export interface PlannedDigest {
  id: string;
  date: string;
  fireAt: Date;
  title: string;
  body: string;
  keys: string[];
}

export const MAX_PENDING = 60;
export const HORIZON_DAYS = 60;

export function classifyEpisode(e: Pick<CatalogEpisode, 'episode' | 'episodeType'>): ReleaseKind {
  if (e.episode === 1) return 'premiere';
  if (e.episodeType === 'finale') return 'finale';
  return 'episode';
}

/** On the local day the episode airs (`airDay`), so a US evening episode reaches Europe the next morning. */
export function episodeRelease(showName: string, e: CatalogEpisode): ReleaseItem | null {
  const date = airDay(e);
  if (!date || e.season === 0) return null;
  return {
    key: `ep:${e.showId}:${e.season}:${e.episode}`,
    date,
    kind: classifyEpisode(e),
    title: showName,
    code: formatEpisodeCode(e.season, e.episode),
  };
}

export function movieRelease(tmdbId: number, name: string, digitalDate: string): ReleaseItem {
  return { key: `mv:${tmdbId}:digital`, date: digitalDate, kind: 'movie', title: name, code: '' };
}

export function wanted(item: ReleaseItem, prefs: ReminderPrefs): boolean {
  switch (item.kind) {
    case 'movie':
      return prefs.movieDigital;
    case 'premiere':
    case 'finale':
      return prefs.premieresFinales || prefs.episodes;
    default:
      return prefs.episodes;
  }
}

function describe(item: ReleaseItem): string {
  switch (item.kind) {
    case 'movie':
      return 'Now out to buy, rent or stream.';
    case 'premiere':
      return `Season premiere ${item.code} is out today.`;
    case 'finale':
      return `Season finale ${item.code} is out today.`;
    default:
      return `${item.code} is out today.`;
  }
}

function label(item: ReleaseItem): string {
  return item.code ? `${item.title} ${item.code}` : item.title;
}

export function planDigests(
  items: readonly ReleaseItem[],
  options: { now: Date; hour: number; minute: number; horizonDays?: number; maxPending?: number },
): PlannedDigest[] {
  const today = toDateString(options.now);
  const last = addDays(today, options.horizonDays ?? HORIZON_DAYS);
  const byDate = new Map<string, ReleaseItem[]>();
  for (const item of items) {
    if (item.date < today || item.date > last) continue;
    const list = byDate.get(item.date) ?? [];
    if (!list.some((i) => i.key === item.key)) list.push(item);
    byDate.set(item.date, list);
  }

  const plans: PlannedDigest[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const fireAt = fromDateString(date);
    fireAt.setHours(options.hour, options.minute, 0, 0);
    if (fireAt.getTime() <= options.now.getTime()) continue;

    const list = byDate.get(date)!.sort((a, b) => a.title.localeCompare(b.title));
    const shown = list.slice(0, 3).map(label);
    const rest = list.length - shown.length;
    plans.push({
      id: `digest-${date}`,
      date,
      fireAt,
      title: list.length === 1 ? list[0].title : `${list.length} releases today`,
      body: list.length === 1 ? describe(list[0]) : shown.join(', ') + (rest > 0 ? ` and ${rest} more` : ''),
      keys: list.map((i) => i.key),
    });
  }
  return plans.slice(0, options.maxPending ?? MAX_PENDING);
}
