import { router } from 'expo-router';
import { useState } from 'react';

import { confirmAction } from '@/components/confirm';
import { thisDevice } from '@/components/format';
import { goBack } from '@/components/nav';
import { providerLabel } from '@/components/sign-in-options';
import { Button, Group, Notice, Row, Screen, Section } from '@/components/ui';
import { deleteAccount, signOut } from '@/services/auth';
import { PLUS_ENABLED } from '@/services/config';
import { useAppState } from '@/state/app-state';

export default function AccountScreen() {
  const { account, setAccount } = useAppState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!account) {
    return (
      <Screen>
        <Notice text="You're not signed in." />
        <Button title="Sign in" onPress={() => router.replace('/auth')} />
      </Screen>
    );
  }
  const email = account.email;

  async function onSignOut() {
    if (!(await confirmAction('Sign out?', `Your library stays on ${thisDevice}.`, 'Sign out'))) return;
    setBusy(true);
    await signOut().catch(() => {});
    setAccount(null);
    goBack('/settings');
  }

  async function onDelete() {
    const confirmed = await confirmAction(
      'Delete your account?',
      `This can't be undone. Your library stays on ${thisDevice}. Export a backup first if you want a copy elsewhere.`,
      'Delete account',
      true,
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount();
      setAccount(null);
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
          <Row title={email ?? 'Apple account'} subtitle={providerLabel(account.provider)} />
          {PLUS_ENABLED ? <Row title="Plan" value="Free" onPress={() => router.push('/plans')} chevron /> : null}
        </Group>
      </Section>

      {account.provider === 'email' && email ? (
        <Section>
          <Group>
            <Row
              title="Change password"
              onPress={() => router.push({ pathname: '/auth/reset', params: { email } })}
              chevron
              disabled={busy}
            />
          </Group>
        </Section>
      ) : null}

      <Section footer={`Your library stays on ${thisDevice} when you sign out.`}>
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
