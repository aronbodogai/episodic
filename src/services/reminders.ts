import * as Notifications from 'expo-notifications';
import type { SQLiteDatabase } from 'expo-sqlite';

import { addDays, toDateString } from '@/core/dates';
import { HORIZON_DAYS, episodeRelease, movieRelease, planDigests, wanted, type ReleaseItem } from '@/core/digest';
import { upcomingEpisodes, upcomingMovies } from '@/data/cache';

import type { Settings } from './settings';

/**
 * Free reminders run entirely on the device: the app plans one digest per day
 * from cached air dates and schedules local notifications. No server, no push token.
 */

export function configureNotificationHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export async function notificationPermission(): Promise<PermissionState> {
  const settings = await Notifications.getPermissionsAsync();
  if (settings.granted || settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return settings.canAskAgain ? 'undetermined' : 'denied';
}

/** Asks only when it hasn't been decided yet. Call it from a "Remind me" tap, never at launch. */
export async function ensureNotificationPermission(): Promise<boolean> {
  const state = await notificationPermission();
  if (state !== 'undetermined') return state === 'granted';
  const result = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: false, allowSound: true },
  });
  return result.granted;
}

/** Everything coming up for titles with reminders on, before the person's filters. */
export async function releaseItems(db: SQLiteDatabase, from: string, to: string): Promise<ReleaseItem[]> {
  const episodes = await upcomingEpisodes(db, from, to);
  const movies = await upcomingMovies(db, from, to);
  return [
    ...episodes.filter((e) => e.remind).flatMap((e) => episodeRelease(e.showName, e) ?? []),
    ...movies.filter((m) => m.remind && m.kind === 'digital').map((m) => movieRelease(m.tmdbId, m.name, m.date)),
  ];
}

/** Replaces all scheduled reminders with a fresh plan. Returns how many were scheduled. */
export async function rescheduleReminders(db: SQLiteDatabase, settings: Settings): Promise<number> {
  if ((await notificationPermission()) !== 'granted') return 0;
  const now = new Date();
  const today = toDateString(now);
  const items = (await releaseItems(db, today, addDays(today, HORIZON_DAYS))).filter((i) => wanted(i, settings.reminders));
  const plans = planDigests(items, { now, hour: settings.digestHour, minute: settings.digestMinute });

  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const plan of plans) {
    await Notifications.scheduleNotificationAsync({
      identifier: plan.id,
      content: { title: plan.title, body: plan.body, data: { date: plan.date } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: plan.fireAt },
    });
  }
  return plans.length;
}
