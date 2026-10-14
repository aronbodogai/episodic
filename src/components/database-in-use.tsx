import { StyleSheet, View } from 'react-native';

import { Button, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** True for the error the web database throws when another page of this site has it open. */
export function isDatabaseInUse(error: unknown): boolean {
  return error instanceof Error && (error.name === 'NoModificationAllowedError' || /createSyncAccessHandle/.test(error.message));
}

/**
 * True for the error Safari throws when the page can't use its private file system (OPFS),
 * as in Private Browsing: "UnknownError: The operation failed for an unknown transient reason".
 */
export function isStorageUnavailable(error: unknown): boolean {
  return error instanceof Error && (error.name === 'UnknownError' || /UnknownError|unknown transient reason/.test(error.message));
}

/** Can the browser give this page a private file system? Safari's Private Browsing can't. */
export async function storageAvailable(): Promise<boolean> {
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

/** Shown on the web when the browser won't store the library, instead of a crash. */
export function NoStorage({ onRetry }: { onRetry: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <Txt variant="title" style={styles.center}>
        {"This browser won't save your library"}
      </Txt>
      <Txt color="textSecondary" style={styles.center}>
        {"Episodic keeps your library in the browser's storage, and this window doesn't allow it. This happens in Private Browsing. Open Episodic in a normal tab, or install the app."}
      </Txt>
      <Button title="Try again" variant="secondary" onPress={onRetry} style={styles.button} />
    </View>
  );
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
