import { Alert } from 'react-native';

export interface MenuButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

/**
 * A question, a list of choices or a short notice. iPhone and Android show native alerts;
 * react-native-web's alerts do nothing, so menu.web.tsx draws its own dialog.
 * `onDismiss` runs when the menu closes without a choice (Android's back button, a tap outside).
 */
export function showMenu(title: string, message?: string, buttons: MenuButton[] = [{ text: 'OK' }], onDismiss?: () => void): void {
  Alert.alert(title, message, buttons, { cancelable: true, onDismiss });
}

/** Where the web draws menus. Native alerts don't need one. */
export function MenuHost() {
  return null;
}
