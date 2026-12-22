import type { SQLiteDatabase } from 'expo-sqlite';

import { base64url, encryptPush, fromBase64url } from '@/core/push-crypto';

import { cloudClient } from './auth';
import { fetchWithTimeout } from './http';
import { kv } from './kv';
import { planReminders, TEST_REMINDER } from './reminder-plan';
import type { Settings } from './settings';

/**
 * Reminders in the browser. A page can't schedule notifications for when it's closed, so the
 * app encrypts each digest for this browser's push subscription and uploads it to the push
 * server (worker/src/push.ts), which delivers it on time. public/push-sw.js shows it.
 * The server only ever sees delivery times and messages it can't read.
 */

const PUSH_URL = (process.env.EXPO_PUBLIC_PUSH_URL ?? '').replace(/\/+$/, '');
const UPLOADED_KEY = 'push-uploaded';
const LINKED_KEY = 'push-linked';
/** Uploads again at least daily, in case the server lost something. */
const REFRESH_MS = 24 * 60 * 60 * 1000;

interface PushMessage {
  title: string;
  body: string;
  /** Replaces an earlier notification with the same tag. */
  tag?: string;
  /** Where a click on the notification opens the app. */
  url: string;
}

export function configureNotificationHandler(): void {
  // The service worker shows pushes, so the page has nothing to set up.
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export type ReminderSupport = 'supported' | 'install' | 'unsupported';

/** iPhone and iPad only allow web push for a web app opened from the Home Screen. */
function isAppleMobile(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function reminderSupport(): ReminderSupport {
  if (!PUSH_URL || typeof window === 'undefined') return 'unsupported';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'supported';
  return isAppleMobile() ? 'install' : 'unsupported';
}

export async function notificationPermission(): Promise<PermissionState> {
  if (reminderSupport() !== 'supported') return 'undetermined';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.permission === 'denied' ? 'denied' : 'undetermined';
}

/** Asks only when it hasn't been decided yet. Browsers require a tap to ask. */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (reminderSupport() !== 'supported') return false;
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  return permission === 'granted';
}

async function serverKey(): Promise<Uint8Array> {
  const res = await fetchWithTimeout(`${PUSH_URL}/key`);
  if (!res.ok) throw new Error(`Push server answered ${res.status}`);
  return fromBase64url(((await res.json()) as { publicKey: string }).publicKey);
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array): boolean {
  return !!a && a.byteLength === b.length && new Uint8Array(a).every((value, i) => value === b[i]);
}

/** This browser's push subscription, made with the push server's current key. */
async function subscription(): Promise<PushSubscription> {
  await navigator.serviceWorker.register('/push-sw.js');
  const registration = await navigator.serviceWorker.ready;
  const key = await serverKey();
  const existing = await registration.pushManager.getSubscription();
  if (existing && sameBytes(existing.options.applicationServerKey, key)) return existing;
  await existing?.unsubscribe();
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
}

async function encrypt(sub: PushSubscription, message: PushMessage): Promise<string> {
  const p256dh = sub.getKey('p256dh');
  const auth = sub.getKey('auth');
  if (!p256dh || !auth) throw new Error('Push subscription has no keys');
  const body = new TextEncoder().encode(JSON.stringify(message));
  return base64url(await encryptPush(body, { p256dh: new Uint8Array(p256dh), auth: new Uint8Array(auth) }));
}

async function post(path: string, method: 'PUT' | 'POST', body: unknown): Promise<void> {
  const res = await fetchWithTimeout(`${PUSH_URL}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Push server answered ${res.status}`);
}

async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return base64url(new Uint8Array(digest));
}

/** Replaces this browser's reminders on the push server. Returns how many are scheduled. */
export async function rescheduleReminders(db: SQLiteDatabase, settings: Settings): Promise<number> {
  if (reminderSupport() !== 'supported' || Notification.permission !== 'granted') return 0;
  const sub = await subscription();
  const plans = await planReminders(db, settings);

  // Encryption is random each time, so compare the plain plan to skip uploads that change nothing.
  const current = await fingerprint([sub.endpoint, plans.map((p) => [p.fireAt.getTime(), p.title, p.body])]);
  const last = kv.get(UPLOADED_KEY)?.split(' ');
  if (last && last[0] === current && Date.now() - Number(last[1]) < REFRESH_MS) return plans.length;

  const reminders = await Promise.all(
    plans.map(async (p) => ({ at: p.fireAt.getTime(), payload: await encrypt(sub, { title: p.title, body: p.body, tag: p.id, url: '/upcoming' }) })),
  );
  await post('/schedule', 'PUT', { endpoint: sub.endpoint, reminders });
  kv.set(UPLOADED_KEY, `${current} ${Date.now()}`);
  return plans.length;
}

/**
 * Plus: lets the push server send this browser the account's alerts (new seasons, endings).
 * Runs after cloud sync, and asks Supabase again at most once a day.
 */
export async function linkAlerts(): Promise<void> {
  if (reminderSupport() !== 'supported' || Notification.permission !== 'granted') return;
  const sub = await subscription();
  const p256dh = sub.getKey('p256dh');
  const auth = sub.getKey('auth');
  if (!p256dh || !auth) return;
  const marker = `${sub.endpoint} ${new Date().toISOString().slice(0, 10)}`;
  if (kv.get(LINKED_KEY) === marker) return;
  const { error } = await cloudClient().rpc('register_push_target', {
    target_endpoint: sub.endpoint,
    target_p256dh: base64url(new Uint8Array(p256dh)),
    target_auth: base64url(new Uint8Array(auth)),
  });
  if (error) throw new Error(error.message);
  kv.set(LINKED_KEY, marker);
}

/** Before signing out: this browser stops getting the account's alerts. */
export async function unlinkAlerts(): Promise<void> {
  kv.remove(LINKED_KEY);
  if (reminderSupport() !== 'supported') return;
  const registration = await navigator.serviceWorker.getRegistration('/push-sw.js');
  const sub = await registration?.pushManager.getSubscription();
  if (sub) await cloudClient().rpc('unregister_push_target', { target_endpoint: sub.endpoint });
}

/** Sends the sample notification through the push server right away. */
export async function sendTestReminder(): Promise<void> {
  const sub = await subscription();
  await post('/test', 'POST', { endpoint: sub.endpoint, payload: await encrypt(sub, { ...TEST_REMINDER, url: '/notifications' }) });
}
