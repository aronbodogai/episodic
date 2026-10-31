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

/**
 * The seasons announced past the last one that aired, in order, each once. A season's date is
 * whichever source has one: they rarely disagree, and the earlier one is safer to show.
 */
export function announcedSeasons(input: RenewalInput, today: string): AnnouncedSeason[] {
  const last = input.lastAiredSeason ?? 0;
  const dates = new Map<number, string | null>();
  for (const s of [...input.tmdbSeasons, ...(input.tvmaze?.seasons ?? [])]) {
    if (s.number <= last || (s.airDate !== null && s.airDate < today)) continue;
    const known = dates.get(s.number) ?? null;
    dates.set(s.number, known === null || (s.airDate !== null && s.airDate < known) ? s.airDate : known);
  }
  return [...dates].map(([number, airDate]) => ({ number, airDate })).sort((a, b) => a.number - b.number);
}

export function renewalStatus(input: RenewalInput, today: string): Renewal {
  if (input.airingNow) return { kind: 'airing' };

  const [next] = announcedSeasons(input, today);
  if (next) return { kind: 'confirmed', season: next.number, date: next.airDate };

  const last = input.lastAiredSeason ?? 0;
  if (input.tmdbStatus === 'Canceled') return { kind: 'canceled' };
  // TVmaze often marks a finished show ended before TMDB does.
  if (input.tmdbStatus === 'Ended' || input.tvmaze?.status === 'Ended') return { kind: 'ended' };
  // A new show that hasn't aired yet but is being made.
  if (last === 0 && (input.tmdbStatus === 'In Production' || input.tmdbStatus === 'Planned')) {
    return { kind: 'confirmed', season: 1, date: null };
  }
  return { kind: 'awaiting' };
}
