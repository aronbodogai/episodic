import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { formatTime } from '@/components/format';
import { Button, Group, Row, Screen, Section, ToggleRow, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { ReminderPrefs } from '@/core/digest';
import { useTheme } from '@/hooks/use-theme';
import { PLUS_ENABLED } from '@/services/config';
import {
  ensureNotificationPermission,
  notificationPermission,
  rescheduleReminders,
  type PermissionState,
} from '@/services/reminders';
import type { Settings } from '@/services/settings';
import { useAppState } from '@/state/app-state';

const TIMES = [7, 8, 9, 12, 18, 20];

export default function NotificationsScreen() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const { settings, updateSettings } = useAppState();
  const [permission, setPermission] = useState<PermissionState | null>(null);

  useFocusEffect(() => {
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

  return (
    <Screen>
      <Group>
        {Platform.OS === 'web' ? (
          <Row title="Reminders run in the iPhone and iPad app" />
        ) : permission === 'granted' ? (
          <Row title="Allowed" subtitle="Change this in iOS Settings." />
        ) : permission === 'denied' ? (
          <Row title="Notifications are off" subtitle="Turn them on in iOS Settings." onPress={() => Linking.openSettings()} chevron />
        ) : (
          <Row title="Not allowed yet" right={<Button small title="Allow" onPress={allow} />} />
        )}
      </Group>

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

      {PLUS_ENABLED ? (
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
  time: { borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
});
