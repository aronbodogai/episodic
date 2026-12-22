import { Platform } from 'react-native';

import { airDay } from '@/core/airtime';
import { daysBetween, fromDateString } from '@/core/dates';
import type { Renewal } from '@/core/renewal';
import type { CatalogEpisode, MediaType, TitleState } from '@/core/types';
import { isTemporaryLibrary } from '@/data/temporary-library';

/** Where the library lives, for copy like "Your library stays on this iPhone." */
export const thisDevice =
  Platform.OS === 'web' ? 'this browser' : Platform.OS === 'ios' ? (Platform.isPad ? 'this iPad' : 'this iPhone') : 'this device';

/** "on this iPhone", or "in this browser" on the web. A private tab's library goes with the tab. */
export const onThisDevice = (): string =>
  Platform.OS !== 'web' ? `on ${thisDevice}` : isTemporaryLibrary() ? 'in this private tab' : 'in this browser';

export function formatDay(date: string, today: string): string {
  const diff = daysBetween(today, date);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return fromDateString(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function formatDate(date: string): string {
  return fromDateString(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** An air time in the device's time zone and clock style, like "21:00" or "9:00 PM". */
export function formatAirTime(stamp: string): string {
  return new Date(stamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** "Tomorrow at 03:00" for an episode with an air time, "Tomorrow" for one with only a date. */
export function formatAirDay(e: Pick<CatalogEpisode, 'airDate' | 'airStamp'>, today: string): string | null {
  const day = airDay(e);
  if (!day) return null;
  return e.airStamp ? `${formatDay(day, today)} at ${formatAirTime(e.airStamp)}` : formatDay(day, today);
}

/** "Season 2 confirmed, no date yet", "Season 2 premieres 12 Mar 2027" or "Ended". Null while still airing. */
export function renewalLabel(r: Renewal): string | null {
  switch (r.kind) {
    case 'airing':
      return null;
    case 'confirmed':
      return r.date ? `Season ${r.season} premieres ${formatDate(r.date)}` : `Season ${r.season} confirmed, no date yet`;
    case 'awaiting':
      return 'No word on another season yet';
    case 'ended':
      return 'Ended';
    case 'canceled':
      return 'Canceled';
  }
}

/** A time of day in the device's clock style, like "21:00" or "9:00 PM". */
export function formatTime(hour: number, minute: number): string {
  return new Date(2026, 0, 1, hour, minute).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function stateLabel(state: TitleState, type: MediaType): string {
  switch (state) {
    case 'watching':
      return 'Watching';
    case 'planned':
      return type === 'movie' ? 'Watchlist' : 'Planned';
    case 'completed':
      return type === 'movie' ? 'Watched' : 'Done';
    case 'dropped':
      return 'Dropped';
  }
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** TMDB keywords are lower case: "star trek" reads as "Star Trek", and "(mcu)" as "(MCU)". */
export function franchiseName(keyword: string): string {
  return keyword.replace(/\([^)]*\)|\S+/g, (word) => (word.startsWith('(') ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)));
}
