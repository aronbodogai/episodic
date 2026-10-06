import { SymbolView, type SFSymbol } from 'expo-symbols';
import { View } from 'react-native';

import type { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** An SF Symbol in a theme color. See icon.web.tsx for the web. */
export function Icon({ name, size = 18, color = 'text' }: { name: SFSymbol; size?: number; color?: ThemeColor }) {
  const theme = useTheme();
  return (
    <SymbolView
      name={name}
      size={size}
      tintColor={theme[color]}
      fallback={<View style={{ width: size, height: size, borderRadius: 4, borderWidth: 1.5, borderColor: theme[color] }} />}
    />
  );
}
