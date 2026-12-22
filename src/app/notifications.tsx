import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { formatTime } from '@/components/format';
import { Button, Group, Notice, Row, Screen, Section, ToggleRow, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { ReminderPrefs } from '@/core/digest';
import { useTheme } from '@/hooks/use-theme';
import { loadAlertSettings, saveAlertSettings, type AlertSettings } from '@/services/alerts';
import { PLUS_ENABLED } from '@/services/config';
import {
  ensureNotificationPermission,
  notificationPermission,
  reminderSupport,
  rescheduleReminders,
  sendTestReminder,
  type PermissionState,
} from '@/services/reminders';
import type { Settings } from '@/services/settings';
import { useAppState } from '@/state/app-state';

const TIMES = [7, 8, 9, 12, 18, 20];

/** Where Plus alerts arrive, which so far is only browsers. */
const ALERTS_FOOTER =
  Platform.OS === 'web'
    ? 'Our server checks your shows every day and alerts this browser, even when Episodic is closed.'
    : 'Our server checks your shows every day and alerts the browsers where you use Episodic with notifications allowed. This app gets them in a later version.';

/** Where people change notification permission on each platform. */
const SYSTEM_SETTINGS = Platform.select({ web: "your browser's site settings", android: 'Android Settings', default: 'iOS Settings' });

export default function NotificationsScreen() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const { settings, updateSettings, account, plus } = useAppState();
  const [alerts, setAlerts] = useState<AlertSettings | null>(null);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [test, setTest] = useState<'sending' | 'sent' | 'failed' | null>(null);
  const support = reminderSupport();

  useFocusEffect(() => {
    if (plus) loadAlertSettings().then(setAlerts, () => setAlerts(null));
    notificationPermission().then(setPermission, () => setPermission(null));
  });

  function apply(patch: Partial<Settings>) {
    updateSettings(patch);
    rescheduleReminders(db, { ...settings, ...patch }).catch(() => {});
  }

  function setPref(key: keyof ReminderPrefs, value: boolean) {
    apply({ reminders: { ...settings.reminders, [key]: value } });
  }

  async function allow() {
    const granted = await ensureNotificationPermission();
    setPermission(await notificationPermission());
    if (granted) rescheduleReminders(db, settings).catch(() => {});
  }

  function setAlert(patch: Partial<AlertSettings>) {
    if (!account || !alerts) return;
    const before = alerts;
    const next = { ...alerts, ...patch };
    setAlerts(next);
    saveAlertSettings(account, next).catch(() => setAlerts(before));
  }

  async function sendTest() {
    setTest('sending');
    try {
      await sendTestReminder();
      setTest('sent');
    } catch {
      setTest('failed');
    }
  }

  return (
    <Screen>
      <Group>
        {support === 'install' ? (
          <Row
            title="Add Episodic to your Home Screen"
            subtitle={
              <Txt variant="footnote" color="textSecondary">
                On iPhone and iPad, reminders work in the Home Screen version: tap Share, then Add to Home Screen, and open it from there.
              </Txt>
            }
          />
        ) : support === 'unsupported' ? (
          <Row title="This browser can't show reminders" subtitle="Try Chrome, Edge, Firefox or Safari." />
        ) : permission === 'granted' ? (
          <Row
            title="Allowed"
            subtitle={`Change this in ${SYSTEM_SETTINGS}.`}
            right={<Button small variant="secondary" title="Send a test" onPress={sendTest} loading={test === 'sending'} />}
          />
        ) : permission === 'denied' ? (
          Platform.OS === 'web' ? (
            <Row
              title="Notifications are blocked"
              subtitle={
                <Txt variant="footnote" color="textSecondary">
                  Allow them for this site in {SYSTEM_SETTINGS}, then come back.
                </Txt>
              }
            />
          ) : (
            <Row title="Notifications are off" subtitle={`Turn them on in ${SYSTEM_SETTINGS}.`} onPress={() => Linking.openSettings()} chevron />
          )
        ) : (
          <Row title="Not allowed yet" right={<Button small title="Allow" onPress={allow} />} />
        )}
      </Group>
      {test === 'sent' ? <Notice text="Sent. It should appear in a few seconds." /> : null}
      {test === 'failed' ? <Notice text="Couldn't send the test. Check your connection and try again." tone="error" /> : null}

      <Section title="Daily digest" footer="One notification a day lists everything out that day.">
        <View style={styles.times}>
          {TIMES.map((h) => {
            const selected = settings.digestHour === h && settings.digestMinute === 0;
            return (
              <Pressable
                key={h}
                onPress={() => apply({ digestHour: h, digestMinute: 0 })}
                accessibilityRole="radio"
                aria-checked={selected}
                style={[styles.time, { borderColor: selected ? theme.tint : theme.line }, selected && { backgroundColor: theme.tint }]}>
                <Txt variant="mono" color={selected ? 'onTint' : 'text'}>
                  {formatTime(h, 0)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section title="Tell me about">
        <Group>
          <ToggleRow title="New episodes" value={settings.reminders.episodes} onValueChange={(v) => setPref('episodes', v)} />
          <ToggleRow
            title="Premieres and finales"
            value={settings.reminders.premieresFinales}
            onValueChange={(v) => setPref('premieresFinales', v)}
          />
          <ToggleRow title="Movie digital releases" value={settings.reminders.movieDigital} onValueChange={(v) => setPref('movieDigital', v)} />
        </Group>
      </Section>

      {plus ? (
        <Section title="Plus alerts" footer={ALERTS_FOOTER}>
          <Group>
            <ToggleRow
              title="New season announced"
              value={alerts?.newSeasons ?? true}
              onValueChange={(v) => setAlert({ newSeasons: v })}
              disabled={!alerts}
            />
            <ToggleRow
              title="Show ended or cancelled"
              value={alerts?.endings ?? true}
              onValueChange={(v) => setAlert({ endings: v })}
              disabled={!alerts}
            />
          </Group>
        </Section>
      ) : PLUS_ENABLED ? (
        <Section footer="These need a server that knows your library, so they come with Plus.">
          <Group>
            <ToggleRow title="New season announced" badge="PLUS" value={false} onValueChange={() => {}} disabled />
            <ToggleRow title="Show ended or cancelled" badge="PLUS" value={false} onValueChange={() => {}} disabled />
            <ToggleRow title="New on my services" badge="PLUS" value={false} onValueChange={() => {}} disabled />
          </Group>
        </Section>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  time: { borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
});
