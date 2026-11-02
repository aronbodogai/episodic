import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { View } from 'react-native';

import type { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** The Material Symbol Android shows for each SF Symbol the app uses. Add a line when the app uses a new one. */
const ANDROID: Partial<Record<SFSymbol, AndroidSymbol>> = {
  'bell.fill': 'notifications',
  checkmark: 'check',
  'checkmark.icloud': 'cloud_done',
  'chevron.right': 'chevron_right',
  'exclamationmark.icloud': 'cloud_off',
  icloud: 'cloud',
  'square.stack': 'stacks',
};

/** An SF Symbol in a theme color, or its Material Symbol on Android. See icon.web.tsx for the web. */
export function Icon({ name, size = 18, color = 'text' }: { name: SFSymbol; size?: number; color?: ThemeColor }) {
  const theme = useTheme();
  return (
    <SymbolView
      name={{ ios: name, android: ANDROID[name] }}
      size={size}
      tintColor={theme[color]}
      fallback={<View style={{ width: size, height: size, borderRadius: 4, borderWidth: 1.5, borderColor: theme[color] }} />}
    />
  );
}
