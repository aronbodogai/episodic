import Ionicons from '@expo/vector-icons/Ionicons';
import type { SFSymbol } from 'expo-symbols';
import type { ComponentProps } from 'react';

import type { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/** SF Symbols only exist on Apple platforms, so the web draws the closest Ionicons. Add a line when the app uses a new symbol. */
const WEB_ICONS: Partial<Record<SFSymbol, IoniconName>> = {
  'bell.fill': 'notifications',
  checkmark: 'checkmark',
  'chevron.right': 'chevron-forward',
  'square.stack': 'layers-outline',
};

export function Icon({ name, size = 18, color = 'text' }: { name: SFSymbol; size?: number; color?: ThemeColor }) {
  const theme = useTheme();
  return <Ionicons name={WEB_ICONS[name] ?? 'ellipse-outline'} size={size} color={theme[color]} />;
}
