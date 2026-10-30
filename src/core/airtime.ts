import { addDays, toDateString } from './dates';
import type { CatalogEpisode } from './types';

/**
 * Exact air times. TMDB only has the original network's local date, so a US evening episode
 * would land a day early in Europe. TVmaze knows the time: its `airstamp` is the moment the
 * episode airs. Where an episode has one, its day is that moment's date in the device's time
 * zone; otherwise it's TMDB's date, as before.
 */

/** The parts of a TVmaze episode that matter here. https://www.tvmaze.com/api */
export interface TvmazeEpisode {
  season: number;
  /** Null for specials. */
  number: number | null;
  /** The network's local date, YYYY-MM-DD. */
  airdate: string;
  /** The network's local time, HH:MM, or empty when TVmaze doesn't know it. */
  airtime: string;
  /** ISO timestamp with an offset. Without an airtime it's a placeholder (noon UTC), not a time. */
  airstamp: string | null;
}

/** The local calendar date the episode airs on: from its air time when known, else TMDB's date. */
export function airDay(e: Pick<CatalogEpisode, 'airDate' | 'airStamp'>): string | null {
  if (e.airStamp) {
    const at = new Date(e.airStamp);
    if (!Number.isNaN(at.getTime())) return toDateString(at);
  }
  return e.airDate;
}

/** Orders by local air day, then by time within the day. Episodes with only a date come first that day. */
export function compareAir(a: Pick<CatalogEpisode, 'airDate' | 'airStamp'>, b: Pick<CatalogEpisode, 'airDate' | 'airStamp'>): number {
  const dayA = airDay(a) ?? '';
  const dayB = airDay(b) ?? '';
  if (dayA !== dayB) return dayA < dayB ? -1 : 1;
  if (!a.airStamp || !b.airStamp) return a.airStamp ? 1 : b.airStamp ? -1 : 0;
  return Date.parse(a.airStamp) - Date.parse(b.airStamp);
}

/**
 * Air times only change the day by one either way, so shows with nothing dated from two days ago
 * on (ended shows, finished seasons) are left alone and cost no TVmaze calls.
 */
export function needsAirTimes(episodes: readonly Pick<CatalogEpisode, 'airDate'>[], today: string): boolean {
  const since = addDays(today, -2);
  return episodes.some((e) => e.airDate !== null && e.airDate >= since);
}

/**
 * Copies TVmaze's air times onto TMDB's episodes. An episode only takes a time when TVmaze lists the
 * same season and number on the same date, so a show the two number differently (anime split into
 * cours, specials) keeps TMDB's dates instead of borrowing another episode's time.
 */
export function matchAirStamps(episodes: readonly CatalogEpisode[], tvmaze: readonly TvmazeEpisode[]): CatalogEpisode[] {
  const stamps = new Map<string, { airdate: string; stamp: string }>();
  for (const t of tvmaze) {
    if (t.number === null || !t.airtime || !t.airstamp) continue;
    const at = new Date(t.airstamp);
    if (Number.isNaN(at.getTime())) continue;
    stamps.set(`${t.season}:${t.number}`, { airdate: t.airdate, stamp: at.toISOString() });
  }
  return episodes.map((e) => {
    const match = stamps.get(`${e.season}:${e.episode}`);
    return { ...e, airStamp: match && e.airDate !== null && match.airdate === e.airDate ? match.stamp : null };
  });
}

/** Keeps earlier air times for episodes whose TMDB date hasn't changed, for when TVmaze can't be reached. */
export function carryAirStamps(episodes: readonly CatalogEpisode[], previous: readonly CatalogEpisode[]): CatalogEpisode[] {
  const before = new Map(previous.map((p) => [`${p.season}:${p.episode}`, p]));
  return episodes.map((e) => {
    const p = before.get(`${e.season}:${e.episode}`);
    return { ...e, airStamp: p?.airStamp && p.airDate === e.airDate ? p.airStamp : null };
  });
}
