import { useEffect, useSyncExternalStore } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { MenuButton } from './menu';

interface Menu {
  title: string;
  message?: string;
  buttons: MenuButton[];
  onDismiss?: () => void;
}

let current: Menu | null = null;
const listeners = new Set<() => void>();

function setMenu(menu: Menu | null): void {
  current = menu;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Same arguments as the native version in menu.tsx: the dialog shows in <MenuHost />. */
export function showMenu(title: string, message?: string, buttons: MenuButton[] = [{ text: 'OK' }], onDismiss?: () => void): void {
  setMenu({ title, message, buttons, onDismiss });
}

/** Draws the open menu. Clicking outside or pressing Escape counts as Cancel. */
export function MenuHost() {
  const theme = useTheme();
  const menu = useSyncExternalStore(subscribe, () => current);
  const cancel = menu?.buttons.find((b) => b.style === 'cancel');

  function close(button?: MenuButton) {
    const open = current;
    setMenu(null);
    if (button) button.onPress?.();
    else open?.onDismiss?.();
  }

  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(cancel);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, cancel]);

  if (!menu) return null;
  const choices = menu.buttons.filter((b) => b !== cancel);

  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => close(cancel)}>
      <Pressable style={styles.backdrop} onPress={() => close(cancel)} accessibilityLabel="Close">
        <Pressable
          style={[styles.dialog, { backgroundColor: theme.background, borderColor: theme.line }]}
          onPress={(event) => event.stopPropagation()}>
          <View style={styles.text}>
            <Txt variant="headline" style={styles.center}>
              {menu.title}
            </Txt>
            {menu.message ? (
              <Txt variant="subhead" color="textSecondary" style={styles.center}>
                {menu.message}
              </Txt>
            ) : null}
          </View>
          {[...choices, ...(cancel ? [cancel] : [])].map((button, i) => (
            <Pressable
              key={`${i}-${button.text}`}
              onPress={() => close(button)}
              accessibilityRole="button"
              style={({ pressed, hovered }) => [
                styles.button,
                { borderTopColor: theme.line },
                (pressed || hovered) && { backgroundColor: theme.backgroundSelected },
              ]}>
              <Txt
                color={button.style === 'destructive' ? 'danger' : button === cancel ? 'textSecondary' : 'tint'}
                style={[styles.center, button === cancel ? null : styles.choice]}>
                {button.text}
              </Txt>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.four, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  dialog: { width: '100%', maxWidth: 360, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  text: { padding: Spacing.four, gap: Spacing.two },
  center: { textAlign: 'center' },
  button: { paddingVertical: 14, paddingHorizontal: Spacing.three, borderTopWidth: StyleSheet.hairlineWidth },
  choice: { fontWeight: '600' },
});
