import { airDay, compareAir } from './airtime';
import type { CatalogEpisode } from './types';

/** Key for a watched mark within one show. */
export function seKey(season: number, episode: number): string {
  return `${season}:${episode}`;
}

function byOrder(a: CatalogEpisode, b: CatalogEpisode): number {
  return a.season - b.season || a.episode - b.episode;
}

/** Regular episodes in viewing order. Season 0 holds specials and never counts. */
export function regularEpisodes(episodes: readonly CatalogEpisode[]): CatalogEpisode[] {
  return episodes.filter((e) => e.season > 0).sort(byOrder);
}

/** Aired on or before `today` on the local calendar: by its air time where known, else by TMDB's date. */
export function isAired(e: CatalogEpisode, today: string): boolean {
  const day = airDay(e);
  return day !== null && day <= today;
}

export interface ShowProgress {
  /** The episode to watch next: the first aired, unwatched episode after the last one watched. */
  next: CatalogEpisode | null;
  /** Aired, unwatched episodes left in `next`'s season, counting `next`. */
  remainingInSeason: number;
  /** Aired, unwatched episodes after the last one watched. */
  toCatchUp: number;
  airedCount: number;
  watchedCount: number;
  /** The next episode that hasn't aired yet. */
  upcoming: CatalogEpisode | null;
}

export function showProgress(
  episodes: readonly CatalogEpisode[],
  watched: ReadonlySet<string>,
  today: string,
): ShowProgress {
  const regular = regularEpisodes(episodes);
  const aired = regular.filter((e) => isAired(e, today));
  const isWatched = (e: CatalogEpisode) => watched.has(seKey(e.season, e.episode));

  let lastWatched = -1;
  aired.forEach((e, i) => {
    if (isWatched(e)) lastWatched = i;
  });

  const ahead = aired.slice(lastWatched + 1).filter((e) => !isWatched(e));
  const next = ahead[0] ?? null;

  const upcoming =
    regular
      .filter((e) => {
        const day = airDay(e);
        return day !== null && day > today;
      })
      .sort((a, b) => compareAir(a, b) || byOrder(a, b))[0] ?? null;

  return {
    next,
    remainingInSeason: next ? ahead.filter((e) => e.season === next.season).length : 0,
    toCatchUp: ahead.length,
    airedCount: aired.length,
    watchedCount: aired.filter(isWatched).length,
    upcoming,
  };
}

export interface SeasonProgress {
  season: number;
  total: number;
  aired: number;
  watched: number;
  firstAirDate: string | null;
}

export function seasonProgress(
  episodes: readonly CatalogEpisode[],
  watched: ReadonlySet<string>,
  today: string,
): SeasonProgress[] {
  const bySeason = new Map<number, SeasonProgress>();
  for (const e of [...episodes].sort(byOrder)) {
    const day = airDay(e);
    let s = bySeason.get(e.season);
    if (!s) {
      s = { season: e.season, total: 0, aired: 0, watched: 0, firstAirDate: day };
      bySeason.set(e.season, s);
    }
    s.total += 1;
    if (isAired(e, today)) s.aired += 1;
    if (watched.has(seKey(e.season, e.episode))) s.watched += 1;
    if (day && (!s.firstAirDate || day < s.firstAirDate)) s.firstAirDate = day;
  }
  return [...bySeason.values()].sort(compareSeasons);
}

/** Seasons in order, with specials last, the way most apps list them. */
export function compareSeasons(a: { season: number }, b: { season: number }): number {
  return Number(a.season === 0) - Number(b.season === 0) || a.season - b.season;
}

/** Every regular episode up to and including the target, for "mark watched up to here". */
export function episodesUpTo(
  episodes: readonly CatalogEpisode[],
  season: number,
  episode: number,
): CatalogEpisode[] {
  return regularEpisodes(episodes).filter((e) => e.season < season || (e.season === season && e.episode <= episode));
}

export function formatEpisodeCode(season: number, episode: number): string {
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}
