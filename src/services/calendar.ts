import type { SQLiteDatabase } from 'expo-sqlite';

import { buildIcs } from '@/core/ics';

import { cloudClient } from './auth';
import { calendarItems } from './files';
import { kv } from './kv';

/**
 * The Plus calendar feed: a private link calendar apps subscribe to. This device builds the
 * calendar from its upcoming episodes and releases and saves it to the account
 * (public.publish_calendar); the episodic-calendar Worker serves it (worker/src/calendar.ts).
 * Devices where someone tapped Add to calendar keep it up to date after each sync.
 */

const CALENDAR_URL = (process.env.EXPO_PUBLIC_CALENDAR_URL ?? '').replace(/\/+$/, '');
const KEY = 'calendar-feed';

interface Published {
  token: string;
  /** What the calendar held when it was last saved, to skip saving the same thing again. */
  fingerprint: string;
}

export function calendarFeedConfigured(): boolean {
  return CALENDAR_URL.length > 0;
}

function load(): Published | null {
  try {
    const raw = kv.get(KEY);
    return raw ? (JSON.parse(raw) as Published) : null;
  } catch {
    return null;
  }
}

const feedUrl = (token: string) => `${CALENDAR_URL}/${token}.ics`;

/** FNV-1a: enough to notice that the calendar changed. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/**
 * Saves this device's calendar to the account's feed and returns the feed's link.
 * `start` creates the feed; otherwise this only updates a feed this device publishes, when it changed.
 */
export async function publishCalendar(db: SQLiteDatabase, options: { start?: boolean } = {}): Promise<string | null> {
  const saved = load();
  if (!options.start && !saved) return null;
  const items = await calendarItems(db);
  const current = fingerprint(JSON.stringify(items));
  if (!options.start && saved?.fingerprint === current) return feedUrl(saved.token);

  const { data, error } = await cloudClient().rpc('publish_calendar', { ics: buildIcs(items, new Date()), start: !!options.start });
  if (error) throw new Error(error.message);
  const token = typeof data === 'string' ? data : null;
  if (!token) {
    // The feed is gone: stop updating it from here.
    kv.remove(KEY);
    return null;
  }
  kv.set(KEY, JSON.stringify({ token, fingerprint: current }));
  return feedUrl(token);
}

/** Replaces the link. Calendars subscribed with the old one stop updating. */
export async function newCalendarLink(): Promise<string> {
  const { data, error } = await cloudClient().rpc('reset_calendar_token');
  if (error || typeof data !== 'string') throw new Error(error?.message ?? 'There is no calendar link yet.');
  const saved = load();
  kv.set(KEY, JSON.stringify({ token: data, fingerprint: saved?.fingerprint ?? '' }));
  return feedUrl(data);
}

/** After signing out: this device stops updating the feed. */
export function forgetCalendar(): void {
  kv.remove(KEY);
}
