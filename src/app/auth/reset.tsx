import { Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInput } from 'react-native';

import { onThisDevice } from '@/components/format';
import { goBack } from '@/components/nav';
import { Button, Field, Notice, Screen, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { codeProblem, emailProblem, MIN_PASSWORD_LENGTH, passwordProblem } from '@/core/auth';
import { useFinishSignIn } from '@/hooks/use-finish-sign-in';
import { sendPasswordCode, setPassword, verifyPasswordCode, type Account } from '@/services/auth';
import { useAppState } from '@/state/app-state';

function message(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Try again.';
}

/**
 * Forgot password (signed out) and change password (signed in with email) share one flow:
 * a code goes to the address, then the code and a new password set it.
 */
export default function ResetPasswordScreen() {
  // verified=1: arrived from a password reset link, which already signed the person in.
  const params = useLocalSearchParams<{ email?: string; verified?: string }>();
  const { account, setAccount } = useAppState();
  const finish = useFinishSignIn();
  const accountEmail = account?.provider === 'email' ? account.email : null;
  const changing = Boolean(accountEmail);
  const fromLink = params.verified === '1' && account ? account : null;
  const [email, setEmail] = useState(accountEmail ?? params.email ?? '');
  const [step, setStep] = useState<'email' | 'code' | 'done'>(fromLink ? 'code' : 'email');
  const [code, setCode] = useState('');
  const [password, setNewPassword] = useState('');
  const [verified, setVerified] = useState<Account | null>(fromLink);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInput>(null);

  async function send() {
    const problem = emailProblem(email);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendPasswordCode(email);
      setStep('code');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const problem = (verified ? null : codeProblem(code)) ?? passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The code signs the person in. If saving the password then fails, a retry doesn't need a new code.
      let signedIn = verified;
      if (!signedIn) {
        signedIn = await verifyPasswordCode(email, code);
        setVerified(signedIn);
        setAccount(signedIn);
      }
      await setPassword(password);
      if (changing) setStep('done');
      else finish(signedIn);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const title = changing ? 'Change password' : 'Reset password';

  if (step === 'done') {
    return (
      <Screen>
        <Stack.Screen options={{ title }} />
        <Notice text="Your password has been changed." />
        <Button title="Done" onPress={() => goBack('/account')} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      {step === 'email' ? (
        <>
          <Txt color="textSecondary">
            {changing
              ? `We'll send a code to ${email} to confirm it's you.`
              : "Enter your account's email address and we'll send you a code to set a new password."}
          </Txt>
          {changing ? null : (
            <Field
              value={email}
              onChangeText={setEmail}
              placeholder="Email"
              accessibilityLabel="Email"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="username"
              returnKeyType="send"
              onSubmitEditing={send}
            />
          )}
          {error ? <Notice text={error} tone="error" /> : null}
          <Button title="Send code" onPress={send} loading={busy} />
        </>
      ) : (
        <>
          <Txt color="textSecondary">
            {verified
              ? 'Choose a new password.'
              : `Enter the code we sent to ${email} and choose a new password. If the email has a link instead, open it ${onThisDevice()}.${changing ? '' : " If the address has no account, there's no email."}`}
          </Txt>
          <View style={{ gap: Spacing.two }}>
            {verified ? null : (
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
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => passwordRef.current?.focus()}
                style={styles.code}
              />
            )}
            <Field
              ref={passwordRef}
              value={password}
              onChangeText={setNewPassword}
              placeholder={`New password (${MIN_PASSWORD_LENGTH} or more characters)`}
              accessibilityLabel="New password"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
              passwordRules={`minlength: ${MIN_PASSWORD_LENGTH};`}
              returnKeyType="done"
              onSubmitEditing={save}
            />
          </View>
          {error ? <Notice text={error} tone="error" /> : null}
          <Button title="Save password" onPress={save} loading={busy} />
          {verified ? null : <Button title="Send a new code" variant="plain" onPress={send} disabled={busy} />}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 24, letterSpacing: 6, textAlign: 'center' },
});
