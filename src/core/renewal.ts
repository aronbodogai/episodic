/**
 * Whether a show is coming back. TMDB's "Returning Series" only means it hasn't ended, not that
 * another season was ordered, so the real signal is an announced season: a season numbered past
 * the last one that aired, which TMDB and TVmaze both list once it's confirmed, often without a
 * date. TVmaze also says "To Be Determined" while a renewal is undecided.
 */

/** A season as either source lists it. */
export interface AnnouncedSeason {
  number: number;
  /** First air date, YYYY-MM-DD, or null when it hasn't been set. */
  airDate: string | null;
}

export interface RenewalInput {
  /** TMDB `status`: "Returning Series", "In Production", "Planned", "Pilot", "Ended" or "Canceled". */
  tmdbStatus: string | null;
  /** TMDB's regular seasons. */
  tmdbSeasons: readonly AnnouncedSeason[];
  /** The season of the latest episode that has aired, or null before the first one. */
  lastAiredSeason: number | null;
  /** Whether an episode of `lastAiredSeason` is still to come. */
  airingNow: boolean;
  /** TVmaze, when the show was found there. */
  tvmaze: { status: string; seasons: readonly AnnouncedSeason[] } | null;
}

export type Renewal =
  /** The current season is still airing. */
  | { kind: 'airing' }
  /** The next season is confirmed, with a premiere date when one is known. */
  | { kind: 'confirmed'; season: number; date: string | null }
  /** Not ended, but no next season announced yet. */
  | { kind: 'awaiting' }
  | { kind: 'ended' }
  | { kind: 'canceled' };

export function renewalStatus(input: RenewalInput, today: string): Renewal {
  if (input.airingNow) return { kind: 'airing' };

  const last = input.lastAiredSeason ?? 0;
  const announced = [...input.tmdbSeasons, ...(input.tvmaze?.seasons ?? [])].filter(
    (s) => s.number > last && (s.airDate === null || s.airDate >= today),
  );
  if (announced.length > 0) {
    const season = Math.min(...announced.map((s) => s.number));
    // Whichever source has a date for it: they rarely disagree, and the earlier one is safer to show.
    const dates = announced.filter((s) => s.number === season && s.airDate !== null).map((s) => s.airDate as string);
    return { kind: 'confirmed', season, date: dates.length > 0 ? dates.sort()[0] : null };
  }

  if (input.tmdbStatus === 'Canceled') return { kind: 'canceled' };
  // TVmaze often marks a finished show ended before TMDB does.
  if (input.tmdbStatus === 'Ended' || input.tvmaze?.status === 'Ended') return { kind: 'ended' };
  // A new show that hasn't aired yet but is being made.
  if (last === 0 && (input.tmdbStatus === 'In Production' || input.tmdbStatus === 'Planned')) {
    return { kind: 'confirmed', season: 1, date: null };
  }
  return { kind: 'awaiting' };
}
