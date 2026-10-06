import { StyleSheet, View } from 'react-native';

import { Button, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** True for the error the web database throws when another page of this site has it open. */
export function isDatabaseInUse(error: unknown): boolean {
  return error instanceof Error && (error.name === 'NoModificationAllowedError' || /createSyncAccessHandle/.test(error.message));
}

/**
 * Shown on the web when another tab holds the library. `stuck` is for a tab that doesn't answer
 * "Use here", such as one opened before tabs could hand over the library: it has to be closed.
 */
export function DatabaseInUse({ onUseHere, stuck = false }: { onUseHere: () => void; stuck?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <Txt variant="title" style={styles.center}>
        Episodic is open in another tab
      </Txt>
      <Txt color="textSecondary" style={styles.center}>
        {stuck
          ? "Another Episodic tab has your library open and didn't hand it over. Close every other Episodic tab, then reload. If none is open, quit and reopen the browser."
          : 'Your library can only be open in one tab at a time.'}
      </Txt>
      <Button title={stuck ? 'Reload' : 'Use here'} onPress={onUseHere} style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.two, padding: Spacing.four },
  center: { textAlign: 'center', maxWidth: 480 },
  button: { marginTop: Spacing.two, minWidth: 200 },
});
