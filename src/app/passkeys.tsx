import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { confirmAction } from '@/components/confirm';
import { formatDate } from '@/components/format';
import { Button, EmptyState, Group, Notice, Row, Screen, Section, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { toDateString } from '@/core/dates';
import { addPasskey, listPasskeys, passkeysSupported, removePasskey, type Passkey } from '@/services/auth';
import { useAppState } from '@/state/app-state';

const ABOUT =
  'A passkey signs you in with your fingerprint, face or screen lock instead of a password. Your browser or password manager keeps it, and it only works for Episodic.';

function day(iso: string): string {
  return formatDate(toDateString(new Date(iso)));
}

function message(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

/** The account's passkeys. Opening this screen is what asks Supabase for them. */
export default function PasskeysScreen() {
  const { account } = useAppState();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = passkeysSupported();
  const signedIn = account !== null;

  useEffect(() => {
    if (!signedIn || !supported) return;
    listPasskeys().then(setPasskeys, (e: unknown) => setError(message(e, "Couldn't load your passkeys. Try again.")));
  }, [signedIn, supported]);

  if (!account) {
    return (
      <Screen>
        <Notice text="You're not signed in." />
        <Button title="Sign in" onPress={() => router.replace('/auth')} />
      </Screen>
    );
  }
  if (!supported) {
    return (
      <Screen>
        <Notice text="Passkeys work in the Episodic web app for now." />
      </Screen>
    );
  }

  async function onAdd() {
    setBusy(true);
    setError(null);
    try {
      if (await addPasskey()) setPasskeys(await listPasskeys());
    } catch (e) {
      setError(message(e, "Couldn't add the passkey. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(passkey: Passkey) {
    const confirmed = await confirmAction(
      'Remove this passkey?',
      "It won't sign you in any more. Your browser or password manager keeps a copy until you delete it there.",
      'Remove',
      true,
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      await removePasskey(passkey.id);
      setPasskeys((list) => list?.filter((p) => p.id !== passkey.id) ?? null);
    } catch (e) {
      setError(message(e, "Couldn't remove the passkey. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {passkeys === null && !error ? (
        <View style={styles.loading}>
          <ActivityIndicator />
          <Txt color="textSecondary">Loading passkeys…</Txt>
        </View>
      ) : null}

      {passkeys?.length === 0 ? (
        <EmptyState title="No passkeys yet" message={ABOUT} actionTitle="Add a passkey" onAction={onAdd} />
      ) : null}

      {passkeys && passkeys.length > 0 ? (
        <>
          <Section footer={ABOUT}>
            <Group>
              {passkeys.map((p) => (
                <Row
                  key={p.id}
                  title={p.name ?? 'Passkey'}
                  subtitle={`Added ${day(p.createdAt)}${p.lastUsedAt ? ` · Last used ${day(p.lastUsedAt)}` : ''}`}
                  right={<Button small variant="secondary" title="Remove" onPress={() => onRemove(p)} disabled={busy} />}
                />
              ))}
            </Group>
          </Section>
          <Button title="Add a passkey" variant="secondary" onPress={onAdd} loading={busy} disabled={busy} />
        </>
      ) : null}

      {error ? <Notice text={error} tone="error" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three },
});
