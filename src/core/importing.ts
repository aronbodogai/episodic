import { episodeKey, titleKey, type Library, type TrackedTitle, type WatchedEpisode } from './types';

/** A TMDB search result offered as a match for an imported row. */
export interface MatchCandidate {
  tmdbId: number;
  title: string;
  year: number | null;
  posterPath: string | null;
  /** The title in its original language, for rows exported with it. */
  originalTitle?: string;
  popularity?: number;
}

function normalizeTitle(s: string): string {
  const latin = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  // Titles in other scripts, such as 千と千尋の神隠し, would otherwise all normalize to "".
  return latin || s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Picks a match by title and year. Returns `match` only when exactly one candidate fits;
 * otherwise the person chooses from `options`.
 *
 * With `guess`, a row without a year whose title several candidates share takes the most popular
 * one when it's at least twice as popular as the next (Titanic from 1997, not 1953), and reports
 * `guessed` so the person can check it. Closer calls, like Aladdin's 1992 and 2019, are left to them.
 */
export function pickMatch(
  entry: { title: string | null; year: number | null },
  candidates: readonly MatchCandidate[],
  { guess = false }: { guess?: boolean } = {},
): { match: MatchCandidate | null; options: MatchCandidate[]; guessed?: boolean } {
  const options = candidates.slice(0, 5);
  if (!entry.title) return { match: null, options };
  const want = normalizeTitle(entry.title);
  const sameTitle = candidates.filter(
    (c) => normalizeTitle(c.title) === want || (c.originalTitle !== undefined && normalizeTitle(c.originalTitle) === want),
  );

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
  if (sameTitle.length === 1) return { match: sameTitle[0], options };
  if (guess && sameTitle.length > 1) {
    const popularity = (c: MatchCandidate) => c.popularity ?? 0;
    const byPopularity = [...sameTitle].sort((a, b) => popularity(b) - popularity(a));
    const [top, next] = byPopularity;
    const choices = byPopularity.slice(0, 5);
    if (popularity(top) > 0 && popularity(top) >= 2 * popularity(next)) {
      return { match: top, options: choices, guessed: true };
    }
    return { match: null, options: choices };
  }
  return { match: null, options };
}

/**
 * Adds titles from another app without overwriting what the person already has:
 * existing titles only gain a missing watch date or rating.
 */
export function applyExternalTitles(
  local: Library,
  incoming: readonly TrackedTitle[],
  now: string,
): { library: Library; changes: TrackedTitle[]; added: number; updated: number; unchanged: number } {
  const byKey = new Map(local.titles.map((t) => [titleKey(t), t]));
  const changed = new Set<string>();
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const imp of incoming) {
    const key = titleKey(imp);
    const existing = byKey.get(key);
    if (!existing || existing.deleted) {
      byKey.set(key, { ...imp, deleted: false, addedAt: now, updatedAt: now });
      changed.add(key);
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
    const isChanged =
      next.imdbId !== existing.imdbId ||
      next.watchedAt !== existing.watchedAt ||
      next.rating !== existing.rating ||
      next.state !== existing.state;
    if (isChanged) {
      byKey.set(key, { ...next, updatedAt: now });
      changed.add(key);
      updated++;
    } else {
      unchanged++;
    }
  }
  return {
    library: { titles: [...byKey.values()], episodes: local.episodes },
    changes: [...changed].map((key) => byKey.get(key)!),
    added,
    updated,
    unchanged,
  };
}

/**
 * Adds watched marks from another app. Marks the person already has are kept as they are;
 * an episode they unwatched here is marked again, since importing it is asking for it.
 */
export function applyExternalEpisodes(
  local: Library,
  incoming: readonly Pick<WatchedEpisode, 'showId' | 'season' | 'episode' | 'watchedAt'>[],
  now: string,
): { changes: WatchedEpisode[]; added: number; unchanged: number } {
  const existing = new Map(local.episodes.map((e) => [episodeKey(e), e]));
  const changes = new Map<string, WatchedEpisode>();
  let unchanged = 0;
  for (const imp of incoming) {
    const key = episodeKey(imp);
    if (existing.get(key)?.deleted === false) {
      unchanged++;
      continue;
    }
    const prev = changes.get(key);
    if (prev && prev.watchedAt <= imp.watchedAt) continue;
    changes.set(key, { showId: imp.showId, season: imp.season, episode: imp.episode, watchedAt: imp.watchedAt, updatedAt: now, deleted: false });
  }
  return { changes: [...changes.values()], added: changes.size, unchanged };
}
