import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { onThisDevice } from '@/components/format';
import { Button, Field, Notice, Screen, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { codeProblem } from '@/core/auth';
import { useAlreadySignedIn } from '@/hooks/use-already-signed-in';
import { useFinishSignIn } from '@/hooks/use-finish-sign-in';
import { confirmEmail, resendConfirmation } from '@/services/auth';

/** Enter the code from the sign-up email. Confirming also signs the person in. */
export default function VerifyEmailScreen() {
  const { email = '' } = useLocalSearchParams<{ email?: string }>();
  const finish = useFinishSignIn();
  const signedIn = useAlreadySignedIn();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function verify() {
    const problem = codeProblem(code);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      finish(await confirmEmail(email, code));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That code didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setSent(false);
    try {
      await resendConfirmation(email);
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send a new code. Try again.");
    }
  }

  if (signedIn) return <Redirect href="/account" />;

  if (!email) {
    return (
      <Screen>
        <Notice text="Start again from the sign-in screen." />
        <Button title="Sign in" onPress={() => router.replace('/auth/email')} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ gap: Spacing.one }}>
        <Txt variant="title">Check your email</Txt>
        <Txt color="textSecondary">
          Enter the code we sent to {email}. It can take a minute to arrive. If the email has a link instead, open it{' '}
          {onThisDevice()} to finish.
        </Txt>
      </View>
      <Field
        value={code}
        onChangeText={(text) => setCode(text.replace(/\D/g, ''))}
        placeholder="Code"
        accessibilityLabel="Code from the email"
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={10}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={verify}
        style={styles.code}
      />
      {error ? <Notice text={error} tone="error" /> : sent ? <Notice text={`We sent a new code to ${email}.`} /> : null}
      <Button title="Confirm" onPress={verify} loading={busy} />
      <Button title="Send a new code" variant="plain" onPress={resend} disabled={busy} />
      <Button
        title="Confirmed on another device? Sign in"
        variant="plain"
        onPress={() => router.replace({ pathname: '/auth/email', params: { mode: 'signin' } })}
        disabled={busy}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 24, letterSpacing: 6, textAlign: 'center' },
});
