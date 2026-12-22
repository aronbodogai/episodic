import { Image } from 'expo-image';
import { router } from 'expo-router';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { onThisDevice } from '@/components/format';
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
  // On a phone the buttons sit at the bottom, within reach of a thumb. Wide windows center everything instead.
  const wide = useWindowDimensions().width >= 768;

  return (
    <View style={[styles.root, { backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom + Spacing.four }]}>
      <View style={[styles.column, wide ? styles.columnWide : styles.fill]}>
        <View style={[styles.hero, !wide && styles.fill]}>
          <Image source={require('@/assets/images/icon.png')} style={styles.icon} accessibilityLabel="Episodic" />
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
            Free. Your library stays {onThisDevice()}.
          </Txt>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: Spacing.four, alignItems: 'center', justifyContent: 'center' },
  column: { width: '100%', maxWidth: 440, justifyContent: 'space-between' },
  columnWide: { gap: Spacing.five },
  hero: { justifyContent: 'center', alignItems: 'center', gap: Spacing.three },
  fill: { flex: 1 },
  icon: { width: 72, height: 72, borderRadius: 16, marginBottom: Spacing.two },
  center: { textAlign: 'center' },
  actions: { gap: Spacing.two },
});
