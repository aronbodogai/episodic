import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { Button, Notice, Screen, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useFinishSignIn } from '@/hooks/use-finish-sign-in';
import { finishRedirect } from '@/services/auth';
import { useAppState } from '@/state/app-state';

/**
 * Where Google sign-in and the links in sign-up and password emails land. On the web the
 * whole page comes back here. On iPhone the browser sheet hands Google's redirect straight
 * back to the app, so this screen runs for email links and any redirect that opens the app.
 */
export default function AuthCallbackScreen() {
  const params = useLocalSearchParams<Record<string, string>>();
  // The full link, fragment included; route params only carry the query string.
  const linkingUrl = Linking.useLinkingURL();
  const { settings, setAccount } = useAppState();
  const finish = useFinishSignIn();
  const [error, setError] = useState<string | null>(null);

  const complete = useEffectEvent(() => {
    const query = Object.entries(params)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&');
    const url =
      Platform.OS === 'web'
        ? window.location.href
        : linkingUrl?.includes('auth/callback')
          ? linkingUrl
          : `episodic://auth/callback?${query}`;
    finishRedirect(url).then(
      ({ account, recovery }) => {
        if (!recovery) {
          finish(account);
          return;
        }
        // A password reset link signs the person in; they still need to choose the new password.
        setAccount(account);
        router.replace({ pathname: '/auth/reset', params: { verified: '1' } });
      },
      (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't sign in. Try again."),
    );
  });

  useEffect(() => {
    complete();
  }, []);

  return (
    <Screen>
      {error ? (
        <>
          <Notice text={error} tone="error" />
          <Button title="Back to sign in" onPress={() => router.replace(settings.onboarded ? '/auth' : '/welcome')} />
        </>
      ) : (
        <View style={styles.waiting}>
          <ActivityIndicator />
          <Txt color="textSecondary">Signing you in…</Txt>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  waiting: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.six },
});
