import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { confirmAction } from '@/components/confirm';
import { onThisDevice } from '@/components/format';
import { showMenu } from '@/components/menu';
import { goBack } from '@/components/nav';
import { providerLabel } from '@/components/sign-in-options';
import { Button, Group, Notice, Row, Screen, Section } from '@/components/ui';
import { cachedSignInMethods, deleteAccount, fetchSignInMethods, passkeysSupported, signOut } from '@/services/auth';
import { forgetCloudSync } from '@/services/cloud-sync';
import { unlinkAlerts } from '@/services/reminders';
import { PLUS_ENABLED } from '@/services/config';
import { useAppState } from '@/state/app-state';

export default function AccountScreen() {
  const { account, setAccount, plus } = useAppState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [methods, setMethods] = useState(cachedSignInMethods);

  useEffect(() => {
    if (passkeysSupported()) fetchSignInMethods().then(setMethods, () => {});
  }, []);

  if (!account) {
    return (
      <Screen>
        <Notice text="You're not signed in." />
        <Button title="Sign in" onPress={() => router.replace('/auth')} />
      </Screen>
    );
  }
  const email = account.email;
  const canChangePassword = account.provider === 'email' && Boolean(email);
  const showPasskeys = methods.passkey && passkeysSupported();

  async function onSignOut() {
    if (!(await confirmAction('Sign out?', `Your library stays ${onThisDevice}.`, 'Sign out'))) return;
    setBusy(true);
    await unlinkAlerts().catch(() => {});
    await signOut().catch(() => {});
    forgetCloudSync();
    setAccount(null);
    goBack('/settings');
  }

  async function onDelete() {
    const confirmed = await confirmAction(
      'Delete your account?',
      `This can't be undone. Your library stays ${onThisDevice}. Export a backup first if you want a copy elsewhere.`,
      'Delete account',
      true,
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      await unlinkAlerts().catch(() => {});
      const deleted = await deleteAccount();
      if (!deleted) {
        setBusy(false);
        return;
      }
      forgetCloudSync();
      setAccount(null);
      if (deleted.appleStillLinked) {
        showMenu(
          'Account deleted',
          'It used Sign in with Apple, so Episodic is still listed in your Apple ID. To remove it, open your Apple ID settings on an iPhone, iPad or Mac, or at account.apple.com, and look under Sign in with Apple.',
        );
      }
      goBack('/settings');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete the account. Try again.");
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Section>
        <Group>
          <Row title={email ?? 'Apple account'} subtitle={providerLabel(account)} />
          {plus ? (
            <Row title="Plan" value="Plus" onPress={() => router.push('/sync')} chevron />
          ) : PLUS_ENABLED ? (
            <Row title="Plan" value="Free" onPress={() => router.push('/plans')} chevron />
          ) : null}
        </Group>
      </Section>

      <Section>
        <Group>
          {canChangePassword ? (
            <Row
              title="Change password"
              onPress={() => router.push({ pathname: '/auth/reset', params: { email } })}
              chevron
              disabled={busy}
            />
          ) : null}
          {showPasskeys ? <Row title="Passkeys" onPress={() => router.push('/passkeys')} chevron disabled={busy} /> : null}
          <Row title="Connected apps" onPress={() => router.push('/connected-apps')} chevron disabled={busy} />
        </Group>
      </Section>

      <Section footer={`Your library stays ${onThisDevice} when you sign out.`}>
        <Group>
          <Row title="Sign out" onPress={onSignOut} disabled={busy} />
        </Group>
      </Section>

      <Section footer="Removes your account for good. To keep a copy of your library elsewhere, export a backup from Settings first.">
        <Group>
          <Row title="Delete account" destructive onPress={onDelete} disabled={busy} />
        </Group>
      </Section>

      {error ? <Notice text={error} tone="error" /> : null}
    </Screen>
  );
}
