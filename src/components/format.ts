import { Platform } from 'react-native';

import { daysBetween, fromDateString } from '@/core/dates';
import type { MediaType, TitleState } from '@/core/types';

/** Where the library lives, for copy like "Your library stays on this iPhone." */
export const thisDevice =
  Platform.OS === 'web' ? 'this browser' : Platform.OS === 'ios' ? (Platform.isPad ? 'this iPad' : 'this iPhone') : 'this device';

/** "on this iPhone", or "in this browser" on the web. */
export const onThisDevice = Platform.OS === 'web' ? 'in this browser' : `on ${thisDevice}`;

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

export function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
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
