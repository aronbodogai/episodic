import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { thisDevice } from '@/components/format';
import { SignInOptions } from '@/components/sign-in-options';
import { Button, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useFinishSignIn } from '@/hooks/use-finish-sign-in';
import { useTheme } from '@/hooks/use-theme';
import { accountsConfigured } from '@/services/auth';

export default function WelcomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const finish = useFinishSignIn();
  const canSignIn = accountsConfigured();

  return (
    <View style={[styles.root, { backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.four }]}>
      <View style={styles.hero}>
        <View style={[styles.logo, { borderColor: theme.text }]}>
          <Txt variant="headline" style={styles.logoText}>
            EPISODIC
          </Txt>
        </View>
        <Txt variant="largeTitle" style={styles.center}>
          Never miss an episode
        </Txt>
        <Txt color="textSecondary" style={styles.center}>
          Track what you watch. Get a heads-up when new episodes, seasons and movies land.
        </Txt>
      </View>

      <View style={styles.actions}>
        <SignInOptions onSignedIn={finish} onEmail={() => router.push('/auth/email')} />
        <Button
          title="Use without an account"
          variant={canSignIn ? 'plain' : 'primary'}
          onPress={() => router.push('/onboarding')}
        />
        <Txt variant="footnote" color="textSecondary" style={styles.center}>
          Free. Your library stays on {thisDevice}.
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: Spacing.four, justifyContent: 'space-between' },
  hero: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Spacing.three },
  logo: { borderWidth: 2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginBottom: Spacing.two },
  logoText: { letterSpacing: 4 },
  center: { textAlign: 'center' },
  actions: { gap: Spacing.two },
});
