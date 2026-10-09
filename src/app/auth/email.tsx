import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type TextInput } from 'react-native';

import { Button, Field, Notice, Screen, Segmented, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { emailProblem, MIN_PASSWORD_LENGTH, passwordProblem } from '@/core/auth';
import { useAlreadySignedIn } from '@/hooks/use-already-signed-in';
import { useFinishSignIn } from '@/hooks/use-finish-sign-in';
import { AuthFailure, registerWithEmail, resendConfirmation, signInWithEmail } from '@/services/auth';

type Mode = 'signin' | 'register';

export default function EmailSignInScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const finish = useFinishSignIn();
  const signedIn = useAlreadySignedIn();
  const [mode, setMode] = useState<Mode>(params.mode === 'register' ? 'register' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInput>(null);
  const registering = mode === 'register';

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function submit() {
    const problem = emailProblem(email) ?? (registering ? passwordProblem(password) : password ? null : 'Enter your password.');
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (registering) {
        const account = await registerWithEmail(email, password);
        if (account) finish(account);
        else router.push({ pathname: '/auth/verify', params: { email: email.trim() } });
      } else {
        finish(await signInWithEmail(email, password));
      }
    } catch (e) {
      if (e instanceof AuthFailure && e.code === 'email_not_confirmed') {
        // Signed up before but never entered the code, so send a fresh one.
        await resendConfirmation(email).catch(() => {});
        router.push({ pathname: '/auth/verify', params: { email: email.trim() } });
      } else {
        setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (signedIn) return <Redirect href="/account" />;

  return (
    <Screen>
      <Stack.Screen options={{ title: registering ? 'Create account' : 'Sign in' }} />
      <Segmented
        options={[
          { value: 'signin', label: 'Sign in' },
          { value: 'register', label: 'Create account' },
        ]}
        value={mode}
        onChange={switchMode}
      />
      <View style={{ gap: Spacing.two }}>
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
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
        />
        <Field
          ref={passwordRef}
          value={password}
          onChangeText={setPassword}
          placeholder={registering ? `Password (${MIN_PASSWORD_LENGTH} or more characters)` : 'Password'}
          accessibilityLabel="Password"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={registering ? 'new-password' : 'current-password'}
          textContentType={registering ? 'newPassword' : 'password'}
          passwordRules={registering ? `minlength: ${MIN_PASSWORD_LENGTH};` : undefined}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      </View>
      {error ? <Notice text={error} tone="error" /> : null}
      <Button title={registering ? 'Create account' : 'Sign in'} onPress={submit} loading={busy} />
      {registering ? (
        <Txt variant="footnote" color="textSecondary">
          We&apos;ll email you a code to confirm the address. Free accounts store only your email address.
        </Txt>
      ) : (
        <Button
          title="Forgot password?"
          variant="plain"
          onPress={() => router.push({ pathname: '/auth/reset', params: { email: email.trim() } })}
        />
      )}
    </Screen>
  );
}
