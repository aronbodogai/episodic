import { titleKey, type Library, type TrackedTitle } from './types';

/** A TMDB search result offered as a match for an imported row. */
export interface MatchCandidate {
  tmdbId: number;
  title: string;
  year: number | null;
  posterPath: string | null;
}

function normalizeTitle(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Picks a match by title and year. Returns `match` only when exactly one candidate fits;
 * otherwise the person chooses from `options`.
 */
export function pickMatch(
  entry: { title: string | null; year: number | null },
  candidates: readonly MatchCandidate[],
): { match: MatchCandidate | null; options: MatchCandidate[] } {
  const options = candidates.slice(0, 5);
  if (!entry.title) return { match: null, options };
  const want = normalizeTitle(entry.title);
  const sameTitle = candidates.filter((c) => normalizeTitle(c.title) === want);

  if (entry.year) {
    const exact = sameTitle.filter((c) => c.year === entry.year);
    if (exact.length === 1) return { match: exact[0], options };
    if (exact.length === 0) {
      // Release years differ by a year between countries surprisingly often.
      const near = sameTitle.filter((c) => c.year !== null && Math.abs(c.year - entry.year!) === 1);
      if (near.length === 1) return { match: near[0], options };
    }
    return { match: null, options: exact.length > 1 ? exact : options };
  }
  return sameTitle.length === 1 ? { match: sameTitle[0], options } : { match: null, options };
}

/**
 * Adds titles from another app without overwriting what the person already has:
 * existing titles only gain a missing watch date or rating.
 */
export function applyExternalTitles(
  local: Library,
  incoming: readonly TrackedTitle[],
  now: string,
): { library: Library; added: number; updated: number; unchanged: number } {
  const byKey = new Map(local.titles.map((t) => [titleKey(t), t]));
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const imp of incoming) {
    const key = titleKey(imp);
    const existing = byKey.get(key);
    if (!existing || existing.deleted) {
      byKey.set(key, { ...imp, deleted: false, addedAt: now, updatedAt: now });
      added++;
      continue;
    }
    const next: TrackedTitle = {
      ...existing,
      imdbId: existing.imdbId ?? imp.imdbId,
      watchedAt: existing.watchedAt ?? imp.watchedAt,
      rating: existing.rating ?? imp.rating,
      state: imp.watchedAt && existing.state !== 'completed' ? 'completed' : existing.state,
    };
    const changed =
      next.imdbId !== existing.imdbId ||
      next.watchedAt !== existing.watchedAt ||
      next.rating !== existing.rating ||
      next.state !== existing.state;
    if (changed) {
      byKey.set(key, { ...next, updatedAt: now });
      updated++;
    } else {
      unchanged++;
    }
  }
  return { library: { titles: [...byKey.values()], episodes: local.episodes }, added, updated, unchanged };
}
