import * as Notifications from 'expo-notifications';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { planReminders, TEST_REMINDER } from './reminder-plan';
import type { Settings } from './settings';

/**
 * Free reminders run entirely on the device: the app plans one digest per day
 * from cached air dates and schedules local notifications. No server, no push token.
 * Browsers can't do that, so the web uses push instead: see reminders.web.ts.
 */

/** Android groups notifications into channels people can turn off one by one. */
const CHANNEL = 'digest';

export function configureNotificationHandler(): void {
  // Android 13 and later only show the permission prompt once a channel exists.
  if (Platform.OS === 'android') {
    Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Daily digest', importance: Notifications.AndroidImportance.DEFAULT }).catch(
      () => {},
    );
  }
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

/** Whether reminders can work here: 'install' means only once the web app is on the Home Screen. */
export type ReminderSupport = 'supported' | 'install' | 'unsupported';

export function reminderSupport(): ReminderSupport {
  return 'supported';
}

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

/** Replaces all scheduled reminders with a fresh plan. Returns how many were scheduled. */
export async function rescheduleReminders(db: SQLiteDatabase, settings: Settings): Promise<number> {
  if ((await notificationPermission()) !== 'granted') return 0;
  const plans = await planReminders(db, settings);

  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const plan of plans) {
    await Notifications.scheduleNotificationAsync({
      identifier: plan.id,
      content: { title: plan.title, body: plan.body, data: { date: plan.date } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: plan.fireAt, channelId: CHANNEL },
    });
  }
  return plans.length;
}

/** Plus alerts reach browsers by web push. The phone apps don't receive them yet, so there's nothing to link. */
export async function linkAlerts(): Promise<void> {}

export async function unlinkAlerts(): Promise<void> {}

/** Shows the sample notification in a couple of seconds. */
export async function sendTestReminder(): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: TEST_REMINDER,
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 2, channelId: CHANNEL },
  });
}
