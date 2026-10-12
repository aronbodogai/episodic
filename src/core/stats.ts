import { addDays, daysBetween, fromDateString, toDateString } from './dates';
import { isAired, regularEpisodes, seKey } from './progress';
import type { CatalogEpisode, TitleState, TrackedTitle, WatchedEpisode } from './types';
import { titleKey } from './types';

/**
 * Time Machine: everything is worked out from the library and the cached TMDB runtimes.
 * A watch is an episode marked watched, or a movie marked watched. Rewatches are not tracked, so
 * every title counts once.
 */

/** Used when TMDB has no runtime for a title and nothing else in the library gives a better guess. */
export const DEFAULT_EPISODE_MINUTES = 40;
export const DEFAULT_MOVIE_MINUTES = 105;

export interface MovieFacts {
  runtime: number | null;
  genres: readonly string[];
}

export interface StatsInput {
  /** Titles that are not deleted. */
  titles: readonly TrackedTitle[];
  /** Watched episodes that are not deleted. */
  watched: readonly WatchedEpisode[];
  /** Cached episodes of every show, by show ID. */
  episodes: ReadonlyMap<number, readonly CatalogEpisode[]>;
  showGenres: ReadonlyMap<number, readonly string[]>;
  movies: ReadonlyMap<number, MovieFacts>;
  /** Today's local date, YYYY-MM-DD. */
  today: string;
}

export interface WatchEvent {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  minutes: number;
  type: 'tv' | 'movie';
  tmdbId: number;
  genres: readonly string[];
  /** True when the minutes are a guess because TMDB had no runtime. */
  estimated: boolean;
}

const mean = (values: readonly number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

/** The local date a watch happened on. A movie keeps the date it was given, an episode a timestamp. */
export function localDate(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : toDateString(d);
}

/** One event per watched episode and per watched movie, with its length. */
export function watchEvents(input: StatsInput): WatchEvent[] {
  const events: WatchEvent[] = [];
  const known = new Set(input.titles.filter((t) => t.type === 'tv').map((t) => t.tmdbId));

  // A show's episodes without a runtime take the show's average, then the library's, then a default.
  const showAverage = new Map<number, number>();
  const everyRuntime: number[] = [];
  for (const [showId, list] of input.episodes) {
    const runtimes = list.map((e) => e.runtime).filter((r): r is number => r !== null && r > 0);
    const avg = mean(runtimes);
    if (avg !== null) showAverage.set(showId, avg);
    everyRuntime.push(...runtimes);
  }
  const libraryAverage = mean(everyRuntime) ?? DEFAULT_EPISODE_MINUTES;

  const runtimeByEpisode = new Map<string, number>();
  for (const [showId, list] of input.episodes) {
    for (const e of list) if (e.runtime && e.runtime > 0) runtimeByEpisode.set(`${showId}:${seKey(e.season, e.episode)}`, e.runtime);
  }

  for (const w of input.watched) {
    // Marks for a show that was removed from the library do not count.
    if (!known.has(w.showId)) continue;
    const date = localDate(w.watchedAt);
    if (!date) continue;
    const exact = runtimeByEpisode.get(`${w.showId}:${seKey(w.season, w.episode)}`);
    events.push({
      date,
      minutes: exact ?? showAverage.get(w.showId) ?? libraryAverage,
      type: 'tv',
      tmdbId: w.showId,
      genres: input.showGenres.get(w.showId) ?? [],
      estimated: exact === undefined,
    });
  }

  const movieRuntimes = [...input.movies.values()].map((m) => m.runtime).filter((r): r is number => r !== null && r > 0);
  const movieAverage = mean(movieRuntimes) ?? DEFAULT_MOVIE_MINUTES;
  for (const t of input.titles) {
    if (t.type !== 'movie' || t.state !== 'completed') continue;
    const date = localDate(t.watchedAt ?? t.updatedAt);
    if (!date) continue;
    const facts = input.movies.get(t.tmdbId);
    const exact = facts?.runtime && facts.runtime > 0 ? facts.runtime : null;
    events.push({
      date,
      minutes: exact ?? movieAverage,
      type: 'movie',
      tmdbId: t.tmdbId,
      genres: facts?.genres ?? [],
      estimated: exact === null,
    });
  }
  return events;
}

export type Period = 'all' | number;

export function periodEvents(events: readonly WatchEvent[], period: Period): WatchEvent[] {
  return period === 'all' ? [...events] : events.filter((e) => e.date.startsWith(`${period}-`));
}

/** Years that have at least one watch, newest first. */
export function watchYears(events: readonly WatchEvent[]): number[] {
  return [...new Set(events.map((e) => Number(e.date.slice(0, 4))))].sort((a, b) => b - a);
}

export interface Streaks {
  longest: number;
  /** Days in a row up to today, or up to yesterday while today is still open. */
  current: number;
}

export function streaks(dates: Iterable<string>, today: string): Streaks {
  const days = [...new Set(dates)].sort();
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const d of days) {
    run = previous !== null && daysBetween(previous, d) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = d;
  }
  const set = new Set(days);
  let cursor = set.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (set.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }
  return { longest, current };
}

export interface ShowTime {
  tmdbId: number;
  name: string;
  posterPath: string | null;
  minutes: number;
  episodes: number;
}

export interface GenreTime {
  genre: string;
  minutes: number;
}

export interface RatingStats {
  /** Half-star steps from 0.5 to 5, index 0 being 0.5. */
  distribution: number[];
  average: number | null;
  count: number;
  best: { tmdbId: number; name: string; posterPath: string | null; rating: number }[];
}

export interface Stats {
  totalMinutes: number;
  tvMinutes: number;
  movieMinutes: number;
  episodeCount: number;
  movieCount: number;
  /** Watches whose length is a guess, because TMDB has no runtime for them. */
  estimatedCount: number;
  eventCount: number;
  firstDate: string | null;
  activeDays: number;
  streaks: Streaks;
  /** Average minutes per calendar day across the period, up to today. */
  minutesPerDay: number;
  busiestMonth: { month: string; minutes: number } | null;
  busiestDay: { date: string; minutes: number } | null;
  /** Minutes per weekday, Monday first. */
  weekdays: number[];
  /** Minutes per date, for the heatmap. */
  perDay: Map<string, number>;
  topShows: ShowTime[];
  genres: GenreTime[];
  ratings: RatingStats;
}

export function computeStats(
  input: StatsInput,
  events: readonly WatchEvent[],
  period: Period,
  options: { topShows?: number; topGenres?: number } = {},
): Stats {
  const picked = periodEvents(events, period);
  const perDay = new Map<string, number>();
  const perMonth = new Map<string, number>();
  const weekdays = new Array<number>(7).fill(0);
  const showMinutes = new Map<number, { minutes: number; episodes: number }>();
  const genreMinutes = new Map<string, number>();
  let tvMinutes = 0;
  let movieMinutes = 0;
  let episodeCount = 0;
  let movieCount = 0;
  let estimatedCount = 0;

  for (const e of picked) {
    perDay.set(e.date, (perDay.get(e.date) ?? 0) + e.minutes);
    const month = e.date.slice(0, 7);
    perMonth.set(month, (perMonth.get(month) ?? 0) + e.minutes);
    weekdays[(fromDateString(e.date).getDay() + 6) % 7] += e.minutes;
    if (e.estimated) estimatedCount++;
    for (const g of e.genres) genreMinutes.set(g, (genreMinutes.get(g) ?? 0) + e.minutes);
    if (e.type === 'tv') {
      tvMinutes += e.minutes;
      episodeCount++;
      const s = showMinutes.get(e.tmdbId) ?? { minutes: 0, episodes: 0 };
      showMinutes.set(e.tmdbId, { minutes: s.minutes + e.minutes, episodes: s.episodes + 1 });
    } else {
      movieMinutes += e.minutes;
      movieCount++;
    }
  }

  const titlesByKey = new Map(input.titles.map((t) => [titleKey(t), t]));
  const topShows = [...showMinutes.entries()]
    .map(([tmdbId, s]) => {
      const t = titlesByKey.get(titleKey({ type: 'tv', tmdbId }));
      return { tmdbId, name: t?.name ?? `TMDB ${tmdbId}`, posterPath: t?.posterPath ?? null, ...s };
    })
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name))
    .slice(0, options.topShows ?? 5);

  const genres = [...genreMinutes.entries()]
    .map(([genre, minutes]) => ({ genre, minutes }))
    .sort((a, b) => b.minutes - a.minutes || a.genre.localeCompare(b.genre))
    .slice(0, options.topGenres ?? 6);

  const dates = [...perDay.keys()].sort();
  const firstDate = dates[0] ?? null;
  const busiestMonth = [...perMonth.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const busiestDay = [...perDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];

  const totalMinutes = tvMinutes + movieMinutes;
  const spanStart = period === 'all' ? firstDate : `${period}-01-01`;
  const spanEnd = period === 'all' || period >= Number(input.today.slice(0, 4)) ? input.today : `${period}-12-31`;
  const spanDays = spanStart ? Math.max(1, daysBetween(spanStart, spanEnd) + 1) : 1;

  return {
    totalMinutes,
    tvMinutes,
    movieMinutes,
    episodeCount,
    movieCount,
    estimatedCount,
    eventCount: picked.length,
    firstDate,
    activeDays: perDay.size,
    streaks: streaks(dates, input.today),
    minutesPerDay: totalMinutes / spanDays,
    busiestMonth: busiestMonth ? { month: busiestMonth[0], minutes: busiestMonth[1] } : null,
    busiestDay: busiestDay ? { date: busiestDay[0], minutes: busiestDay[1] } : null,
    weekdays,
    perDay,
    topShows,
    genres,
    ratings: ratingStats(input.titles, picked),
  };
}

/** Ratings exist for movies only. In a year, only movies watched that year count. */
function ratingStats(titles: readonly TrackedTitle[], picked: readonly WatchEvent[]): RatingStats {
  const inPeriod = new Set(picked.filter((e) => e.type === 'movie').map((e) => e.tmdbId));
  const rated = titles.filter((t) => t.type === 'movie' && t.rating !== null && t.rating > 0 && inPeriod.has(t.tmdbId));
  const distribution = new Array<number>(10).fill(0);
  for (const t of rated) distribution[Math.min(9, Math.max(0, Math.round((t.rating as number) * 2) - 1))]++;
  const average = mean(rated.map((t) => t.rating as number));
  const best = [...rated]
    .sort((a, b) => (b.rating as number) - (a.rating as number) || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((t) => ({ tmdbId: t.tmdbId, name: t.name, posterPath: t.posterPath, rating: t.rating as number }));
  return { distribution, average, count: rated.length, best };
}

export type ProjectionBasis = 'recent' | 'year';

export interface Projection {
  years: number;
  /** Calendar year the projection ends in. */
  endYear: number;
  /** Total minutes watched by then, counting everything watched so far. */
  totalMinutes: number;
  /** Only the minutes still to come. */
  addedMinutes: number;
}

export interface ProjectionResult {
  minutesPerDay: number;
  basisDays: number;
  projections: Projection[];
}

const DAYS_PER_YEAR = 365.25;

/**
 * Carries on at the recent pace: the last 90 days, or the last 365. A short history is not stretched
 * thin: the pace is the minutes watched since the first watch, over the days since then, when that is shorter.
 */
export function project(
  events: readonly WatchEvent[],
  today: string,
  basis: ProjectionBasis,
  horizons: readonly number[] = [10, 20, 30],
): ProjectionResult {
  const window = basis === 'recent' ? 90 : 365;
  const total = events.reduce((sum, e) => sum + e.minutes, 0);
  const first = events.map((e) => e.date).sort()[0];
  const sinceFirst = first ? daysBetween(first, today) + 1 : 1;
  const basisDays = Math.max(1, Math.min(window, sinceFirst));
  const from = addDays(today, -(basisDays - 1));
  const recent = events.filter((e) => e.date >= from && e.date <= today).reduce((sum, e) => sum + e.minutes, 0);
  const minutesPerDay = recent / basisDays;
  const thisYear = Number(today.slice(0, 4));
  return {
    minutesPerDay,
    basisDays,
    projections: horizons.map((years) => {
      const addedMinutes = Math.round(minutesPerDay * DAYS_PER_YEAR * years);
      return { years, endYear: thisYear + years, totalMinutes: total + addedMinutes, addedMinutes };
    }),
  };
}

export interface Backlog {
  /** Minutes still to watch of aired episodes of shows being watched or planned, and of watchlist movies. */
  minutes: number;
  episodes: number;
  movies: number;
}

/** How long the unwatched, already released part of the library would take. */
export function backlog(input: StatsInput): Backlog {
  const watchedByShow = new Map<number, Set<string>>();
  for (const w of input.watched) {
    let set = watchedByShow.get(w.showId);
    if (!set) watchedByShow.set(w.showId, (set = new Set()));
    set.add(seKey(w.season, w.episode));
  }
  const everyRuntime = [...input.episodes.values()].flat().map((e) => e.runtime).filter((r): r is number => r !== null && r > 0);
  const libraryAverage = mean(everyRuntime) ?? DEFAULT_EPISODE_MINUTES;

  let minutes = 0;
  let episodes = 0;
  let movies = 0;
  for (const t of input.titles) {
    if (t.type === 'tv' && (t.state === 'watching' || t.state === 'planned')) {
      const list = regularEpisodes(input.episodes.get(t.tmdbId) ?? []).filter((e) => isAired(e, input.today));
      const runtimes = list.map((e) => e.runtime).filter((r): r is number => r !== null && r > 0);
      const average = mean(runtimes) ?? libraryAverage;
      const seen = watchedByShow.get(t.tmdbId) ?? new Set<string>();
      for (const e of list) {
        if (seen.has(seKey(e.season, e.episode))) continue;
        minutes += e.runtime && e.runtime > 0 ? e.runtime : average;
        episodes++;
      }
    } else if (t.type === 'movie' && t.state === 'planned') {
      const runtime = input.movies.get(t.tmdbId)?.runtime;
      minutes += runtime && runtime > 0 ? runtime : DEFAULT_MOVIE_MINUTES;
      movies++;
    }
  }
  return { minutes: Math.round(minutes), episodes, movies };
}

export interface Completion {
  tv: Record<TitleState, number>;
  movies: Record<TitleState, number>;
}

export function completion(titles: readonly TrackedTitle[]): Completion {
  const zero = (): Record<TitleState, number> => ({ watching: 0, planned: 0, completed: 0, dropped: 0 });
  const out: Completion = { tv: zero(), movies: zero() };
  for (const t of titles) out[t.type === 'tv' ? 'tv' : 'movies'][t.state]++;
  return out;
}

export interface Comparison {
  label: string;
  /** How many times the watch time fits into it. */
  times: number;
}

const COMPARISONS: readonly { label: string; minutes: number }[] = [
  { label: 'Lord of the Rings trilogy marathons', minutes: 558 },
  { label: 'full-time work weeks', minutes: 40 * 60 },
  { label: 'non-stop flights around the Earth', minutes: 2670 },
  { label: 'Apollo 11 missions to the Moon and back', minutes: 11_718 },
];

export function comparisons(totalMinutes: number): Comparison[] {
  return COMPARISONS.map((c) => ({ label: c.label, times: totalMinutes / c.minutes }));
}

/** "3 h 20 min", "5 d 4 h", "2 y 41 d": the two biggest units. */
export function formatDuration(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h${minutes % 60 > 0 ? ` ${minutes % 60} min` : ''}`;
  const days = Math.floor(hours / 24);
  if (days < 730) return `${days} d${hours % 24 > 0 ? ` ${hours % 24} h` : ''}`;
  const years = Math.floor(days / DAYS_PER_YEAR);
  const rest = Math.round(days - years * DAYS_PER_YEAR);
  return `${years} y${rest > 0 ? ` ${rest} d` : ''}`;
}

/** The comparison number: 12 for a whole number, 2.4 for a fraction, "under 0.1" when tiny. */
export function formatTimes(times: number): string {
  if (times >= 10) return Math.round(times).toLocaleString();
  if (times >= 0.1) return times.toFixed(1);
  return times > 0 ? '<0.1' : '0';
}

export function shareSummary(stats: Stats, label: string): string {
  const lines = [`My Episodic Time Machine (${label})`, `${formatDuration(stats.totalMinutes)} watched`];
  lines.push(`${stats.episodeCount.toLocaleString()} episodes, ${stats.movieCount.toLocaleString()} movies`);
  const top = stats.topShows[0];
  if (top) lines.push(`Most watched: ${top.name} (${formatDuration(top.minutes)})`);
  if (stats.streaks.longest > 1) lines.push(`Longest streak: ${stats.streaks.longest} days`);
  return lines.join('\n');
}
