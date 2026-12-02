import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { Button, Group, Notice, Row, Screen, Section, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { describeScopes, validAuthorizationId } from '@/core/consent';
import { decideConsent, getConsentRequest, rememberPendingConsent, type ConsentRequest } from '@/services/auth';
import { useAppState } from '@/state/app-state';

/** What every connected app can do, whatever scopes it asked for (public.check_request). */
const READS = [
  'Search the shows and movies you track, with their status and your ratings',
  'See which episodes you watched, and when',
];

/** Shown when Supabase no longer has the request: it expired, was used, or was for another account. */
const BLOCKED = "This request can't be used any more. Go back to the app you were connecting and try again.";

function host(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * Supabase Auth's OAuth 2.1 server sends people here (through episodic.aroncreates.com/oauth/consent)
 * when an AI agent or another app wants to connect to their account, for example to use Episodic's
 * MCP server. They approve or deny it, and Supabase sends them back to that app.
 */
export default function ConsentScreen() {
  const { authorization_id: id } = useLocalSearchParams<{ authorization_id?: string }>();
  const { account } = useAppState();
  const [request, setRequest] = useState<Extract<ConsentRequest, { kind: 'ask' }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const valid = validAuthorizationId(id);
  const signedIn = account !== null;

  useEffect(() => {
    if (Platform.OS !== 'web' || !valid || !signedIn) return;
    let current = true;
    getConsentRequest(id).then(
      (result) => {
        if (!current) return;
        if (result.kind === 'redirect') {
          setLeaving(true);
          window.location.assign(result.url);
        } else {
          setRequest(result);
        }
      },
      () => current && setError(BLOCKED),
    );
    return () => {
      current = false;
    };
  }, [id, valid, signedIn]);

  if (Platform.OS !== 'web') {
    return (
      <Screen>
        <Notice text="Apps connect to your account in the Episodic web app. Start again from the app you were connecting." />
      </Screen>
    );
  }
  if (!valid) {
    return (
      <Screen>
        <Notice text="There's no request to approve here. Start again from the app you were connecting." />
      </Screen>
    );
  }
  if (!signedIn) {
    return (
      <Screen>
        <View style={{ gap: Spacing.one }}>
          <Txt variant="title">Sign in to connect an app</Txt>
          <Txt color="textSecondary">
            An app wants to read your Episodic library. Sign in to the account it should use, then choose whether to allow it.
          </Txt>
        </View>
        <Button
          title="Sign in"
          onPress={() => {
            rememberPendingConsent(id);
            router.push('/auth');
          }}
        />
      </Screen>
    );
  }
  if (error) {
    return (
      <Screen>
        <Notice text={error} tone="error" />
      </Screen>
    );
  }
  if (!request || leaving) {
    return (
      <Screen>
        <View style={styles.waiting}>
          <ActivityIndicator />
          <Txt color="textSecondary">{leaving ? 'Returning to the app…' : 'Loading the request…'}</Txt>
        </View>
      </Screen>
    );
  }

  async function decide(approve: boolean) {
    setBusy(true);
    setError(null);
    try {
      const url = await decideConsent(id!, approve);
      setLeaving(true);
      window.location.assign(url);
    } catch {
      setError(BLOCKED);
      setBusy(false);
    }
  }

  const website = host(request.clientUri);
  const returnsTo = host(request.redirectUri) ?? request.redirectUri;
  const profile = describeScopes(request.scope);

  return (
    <Screen>
      <View style={{ gap: Spacing.one }}>
        <Txt variant="title">Allow {request.clientName} to read your Episodic library?</Txt>
        <Txt color="textSecondary">
          Signed in as {request.email}. Only allow apps you trust: anyone could name an app anything.
        </Txt>
      </View>

      <Section title="It will be able to">
        <Group>
          {[...READS, ...profile].map((line) => (
            <Row key={line} title={line} numberOfLines={3} />
          ))}
        </Group>
      </Section>

      <Section
        title="It won't be able to"
        footer="Your library stays on your devices unless you have Plus, so without it the app can only search shows and movies. Disconnect it any time in Settings → Account → Connected apps.">
        <Group>
          <Row title="Add, change or remove anything in your library, or mark episodes watched" numberOfLines={3} />
        </Group>
      </Section>

      <Section title="About the app">
        <Group>
          <Row title="Name" value={request.clientName} />
          {website ? <Row title="Website" value={website} /> : null}
          <Row title="Returns to" value={returnsTo} />
        </Group>
      </Section>

      <View style={{ gap: Spacing.two }}>
        <Button title="Allow" onPress={() => decide(true)} loading={busy} disabled={busy} />
        <Button title="Don't allow" variant="secondary" onPress={() => decide(false)} disabled={busy} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  waiting: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.six },
});
