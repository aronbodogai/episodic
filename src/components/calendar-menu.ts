import type { SQLiteDatabase } from 'expo-sqlite';
import { Linking, Platform, Share } from 'react-native';

import { confirmAction } from '@/components/confirm';
import { showMenu, type MenuButton } from '@/components/menu';
import { subscribeLinks } from '@/core/ics';
import { newCalendarLink, publishCalendar } from '@/services/calendar';

const LABELS = { apple: 'Apple Calendar', google: 'Google Calendar', outlook: 'Outlook' } as const;
/** Each platform's own calendar first. Android phones don't have Apple Calendar. */
const ORDER: (keyof typeof LABELS)[] =
  Platform.OS === 'ios' ? ['apple', 'google', 'outlook'] : Platform.OS === 'android' ? ['google', 'outlook'] : ['google', 'apple', 'outlook'];

const reason = (error: unknown) => (error instanceof Error ? error.message : 'Try again in a moment.');

async function shareLink(url: string): Promise<void> {
  if (Platform.OS === 'web') {
    await navigator.clipboard.writeText(url);
    showMenu('Link copied', 'In your calendar app, add a calendar from a URL (a subscription) and paste it.');
  } else {
    await Share.share({ message: url });
  }
}

function showLinks(url: string): void {
  const links = subscribeLinks(url);
  const buttons: MenuButton[] = [
    ...ORDER.map((app) => ({
      text: LABELS[app],
      onPress: () => {
        Linking.openURL(links[app]).catch(() => shareLink(url).catch(() => {}));
      },
    })),
    { text: Platform.OS === 'web' ? 'Copy link' : 'Share link', onPress: () => void shareLink(url).catch(() => {}) },
    { text: 'Make a new link', style: 'destructive', onPress: () => void resetLink() },
    { text: 'Cancel', style: 'cancel' },
  ];
  showMenu('Add to calendar', 'Pick your calendar app. It subscribes to your upcoming episodes and releases, and keeps them up to date.', buttons);
}

async function resetLink(): Promise<void> {
  const confirmed = await confirmAction(
    'Make a new link?',
    'Calendars subscribed with the current link stop updating. Add the new link to keep your episodes there.',
    'Make new link',
    true,
  );
  if (!confirmed) return;
  try {
    showLinks(await newCalendarLink());
  } catch (error) {
    showMenu("Couldn't make a new link", reason(error));
  }
}

/** Saves this device's calendar to the account, then offers the calendar apps to subscribe with. */
export async function openCalendarMenu(db: SQLiteDatabase): Promise<void> {
  try {
    const url = await publishCalendar(db, { start: true });
    if (!url) throw new Error('Try again in a moment.');
    showLinks(url);
  } catch (error) {
    showMenu("Couldn't set up your calendar", reason(error));
  }
}
