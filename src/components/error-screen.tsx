import type { ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { errorCode } from '@/core/error-code';
import { useTheme } from '@/hooks/use-theme';
import { reloadForMissingFile } from '@/services/reload';

/** Shown instead of the app when a screen crashes. The code tells apart errors people report. */
export function ErrorScreen({ error, retry }: ErrorBoundaryProps) {
  const theme = useTheme();

  useEffect(() => {
    console.error(error);
    reloadForMissingFile(error);
  }, [error]);

  return (
    <View accessibilityRole="alert" style={[styles.root, { backgroundColor: theme.background }]}>
      <Txt variant="title" style={styles.center}>
        Something went wrong
      </Txt>
      <Txt color="textSecondary" style={styles.center}>
        Your library is safe. Try again, and if it keeps happening, close and reopen Episodic.
      </Txt>
      <Txt variant="mono" color="textSecondary" style={styles.center}>
        {`Error code ${errorCode(error)}`}
      </Txt>
      <Button title="Try again" onPress={retry} style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.two, padding: Spacing.four },
  center: { textAlign: 'center', maxWidth: 480 },
  button: { marginTop: Spacing.two, minWidth: 200 },
});
