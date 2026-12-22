import { Redirect, router } from 'expo-router';
import { View } from 'react-native';

import { onThisDevice } from '@/components/format';
import { SignInOptions } from '@/components/sign-in-options';
import { Notice, Screen, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useAlreadySignedIn } from '@/hooks/use-already-signed-in';
import { useFinishSignIn } from '@/hooks/use-finish-sign-in';
import { accountsConfigured } from '@/services/auth';

export default function SignInScreen() {
  const finish = useFinishSignIn();
  const signedIn = useAlreadySignedIn();

  if (signedIn) return <Redirect href="/account" />;

  if (!accountsConfigured()) {
    return (
      <Screen>
        <Notice text="Accounts aren't available in this build." />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ gap: Spacing.one }}>
        <Txt variant="title">Sign in or create an account</Txt>
        <Txt color="textSecondary">Free. Your library stays {onThisDevice()}; the account only keeps your email address.</Txt>
      </View>
      <SignInOptions onSignedIn={finish} onEmail={() => router.push('/auth/email')} />
    </Screen>
  );
}
