import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { confirmAction } from '@/components/confirm';
import { formatDate } from '@/components/format';
import { Button, EmptyState, Group, Notice, Row, Screen, Section, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { toDateString } from '@/core/dates';
import { disconnectApp, listConnectedApps, type ConnectedApp } from '@/services/auth';
import { useAppState } from '@/state/app-state';

const ABOUT =
  'Apps such as AI assistants that you allowed to read your Episodic library. They can search it and see what you watched, but never change anything.';

function message(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

function host(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** Apps connected through the consent screen (src/app/oauth/consent.tsx), and disconnecting them. */
export default function ConnectedAppsScreen() {
  const { account } = useAppState();
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = account !== null;

  useEffect(() => {
    if (!signedIn) return;
    listConnectedApps().then(setApps, (e: unknown) => setError(message(e, "Couldn't load your connected apps. Try again.")));
  }, [signedIn]);

  if (!account) {
    return (
      <Screen>
        <Notice text="You're not signed in." />
        <Button title="Sign in" onPress={() => router.replace('/auth')} />
      </Screen>
    );
  }

  async function onDisconnect(app: ConnectedApp) {
    const confirmed = await confirmAction(
      `Disconnect ${app.name}?`,
      "It's signed out right away and can't read your library any more. It can ask to connect again.",
      'Disconnect',
      true,
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      await disconnectApp(app.clientId);
      setApps((list) => list?.filter((a) => a.clientId !== app.clientId) ?? null);
    } catch (e) {
      setError(message(e, "Couldn't disconnect the app. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {apps === null && !error ? (
        <View style={styles.loading}>
          <ActivityIndicator />
          <Txt color="textSecondary">Loading connected apps…</Txt>
        </View>
      ) : null}

      {apps?.length === 0 ? <EmptyState title="No connected apps" message={ABOUT} /> : null}

      {apps && apps.length > 0 ? (
        <Section footer={ABOUT}>
          <Group>
            {apps.map((app) => (
              <Row
                key={app.clientId}
                title={app.name}
                subtitle={[host(app.website), `Connected ${formatDate(toDateString(new Date(app.connectedAt)))}`].filter(Boolean).join(' · ')}
                right={<Button small variant="secondary" title="Disconnect" onPress={() => onDisconnect(app)} disabled={busy} />}
              />
            ))}
          </Group>
        </Section>
      ) : null}

      {error ? <Notice text={error} tone="error" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three },
});
