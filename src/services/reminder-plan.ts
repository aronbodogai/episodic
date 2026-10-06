import type { SQLiteDatabase } from 'expo-sqlite';

import { addDays, toDateString } from '@/core/dates';
import { HORIZON_DAYS, episodeRelease, movieRelease, planDigests, wanted, type PlannedDigest, type ReleaseItem } from '@/core/digest';
import { upcomingEpisodes, upcomingMovies } from '@/data/cache';

import type { Settings } from './settings';

/** Everything coming up for titles with reminders on, before the person's filters. */
export async function releaseItems(db: SQLiteDatabase, from: string, to: string): Promise<ReleaseItem[]> {
  const episodes = await upcomingEpisodes(db, from, to);
  const movies = await upcomingMovies(db, from, to);
  return [
    ...episodes.filter((e) => e.remind).flatMap((e) => episodeRelease(e.showName, e) ?? []),
    ...movies.filter((m) => m.remind && m.kind === 'digital').map((m) => movieRelease(m.tmdbId, m.name, m.date)),
  ];
}

/** The digests still to come, from cached air dates and the person's reminder settings. */
export async function planReminders(db: SQLiteDatabase, settings: Settings, now = new Date()): Promise<PlannedDigest[]> {
  const today = toDateString(now);
  const items = (await releaseItems(db, today, addDays(today, HORIZON_DAYS))).filter((i) => wanted(i, settings.reminders));
  return planDigests(items, { now, hour: settings.digestHour, minute: settings.digestMinute });
}

/** The sample notification behind "Send a test". */
export const TEST_REMINDER = { title: 'Episodic', body: 'Reminders work. Your daily digest will look like this.' };
