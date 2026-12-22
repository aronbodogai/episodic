import * as AppleAuthentication from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Notice } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  appleSignInAvailable,
  cachedSignInMethods,
  fetchSignInMethods,
  passkeysSupported,
  signInWithApple,
  signInWithGoogle,
  signInWithPasskey,
  type Account,
} from '@/services/auth';

export function providerLabel(account: Account): string {
  if (account.passkey) return 'Signed in with a passkey';
  if (account.provider === 'apple') return 'Signed in with Apple';
  if (account.provider === 'google') return 'Signed in with Google';
  return 'Signed in with email';
}

/** Colors from Google's sign-in branding guidelines. */
const GOOGLE_COLORS = {
  light: { background: '#FFFFFF', border: '#747775', text: '#1F1F1F' },
  dark: { background: '#131314', border: '#8E918F', text: '#E3E3E3' },
};

function GoogleButton({ onPress, loading, disabled }: { onPress: () => void; loading: boolean; disabled: boolean }) {
  const scheme = useColorScheme();
  const colors = GOOGLE_COLORS[scheme === 'dark' ? 'dark' : 'light'];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      style={({ pressed }) => [
        styles.button,
        styles.google,
        { backgroundColor: colors.background, borderColor: colors.border },
        (pressed || disabled) && { opacity: 0.7 },
      ]}>
      {loading ? (
        <ActivityIndicator color={colors.text} />
      ) : (
        <>
          <Image source={require('@/assets/images/google-g.svg')} style={styles.googleLogo} contentFit="contain" accessibilityLabel="" />
          <Text style={[styles.googleText, { color: colors.text }]}>Continue with Google</Text>
        </>
      )}
    </Pressable>
  );
}

/**
 * Sign in with Apple, Google, email or a passkey. Apple comes first and at the same size as
 * Google, which App Review expects when an app offers another social login (guideline 4.8).
 * Buttons for methods the Supabase project hasn't turned on are left out. A passkey only signs
 * in to an account that already has one, so it comes last.
 */
export function SignInOptions({ onSignedIn, onEmail }: { onSignedIn: (account: Account) => void; onEmail: () => void }) {
  const scheme = useColorScheme();
  const [methods, setMethods] = useState(cachedSignInMethods);
  const [appleReady, setAppleReady] = useState(false);
  const [busy, setBusy] = useState<'apple' | 'google' | 'passkey' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    appleSignInAvailable().then(setAppleReady, () => setAppleReady(false));
    fetchSignInMethods().then(setMethods, () => {});
  }, []);

  async function run(kind: 'apple' | 'google' | 'passkey', signIn: () => Promise<Account | null>) {
    setBusy(kind);
    setError(null);
    try {
      const account = await signIn();
      // On the web, Google sign-in is leaving this page; keep the spinner until it's gone.
      if (!account && kind === 'google' && Platform.OS === 'web') return;
      setBusy(null);
      if (account) onSignedIn(account);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "Couldn't sign in. Try again.");
    }
  }

  const showApple = methods.apple && appleReady;
  const showPasskey = methods.passkey && passkeysSupported();
  if (!showApple && !methods.google && !methods.email && !showPasskey) return null;

  return (
    <View style={styles.root}>
      {showApple ? (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={
            scheme === 'dark'
              ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
              : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
          }
          cornerRadius={12}
          style={styles.button}
          onPress={() => {
            if (!busy) run('apple', signInWithApple);
          }}
        />
      ) : null}
      {methods.google ? (
        <GoogleButton loading={busy === 'google'} disabled={busy === 'apple'} onPress={() => run('google', signInWithGoogle)} />
      ) : null}
      {methods.email ? <Button title="Continue with email" variant="secondary" onPress={onEmail} disabled={busy !== null} /> : null}
      {showPasskey ? (
        <Button
          title="Sign in with a passkey"
          variant="secondary"
          loading={busy === 'passkey'}
          disabled={busy !== null}
          onPress={() => run('passkey', signInWithPasskey)}
        />
      ) : null}
      {error ? <Notice text={error} tone="error" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.two },
  button: { height: 48 },
  google: {
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: Spacing.three,
  },
  googleLogo: { width: 18, height: 18 },
  googleText: { fontSize: 17, fontWeight: '600' },
});
