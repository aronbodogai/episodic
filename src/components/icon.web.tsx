import Ionicons from '@expo/vector-icons/Ionicons';
import type { SFSymbol } from 'expo-symbols';
import type { ComponentProps } from 'react';

import type { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/** SF Symbols only exist on Apple platforms, so the web draws the closest Ionicons. Add a line when the app uses a new symbol. */
const WEB_ICONS: Partial<Record<SFSymbol, IoniconName>> = {
  'arrow.left': 'arrow-back',
  'bell.fill': 'notifications',
  checkmark: 'checkmark',
  'checkmark.icloud': 'cloud-done-outline',
  'chevron.right': 'chevron-forward',
  'exclamationmark.icloud': 'cloud-offline-outline',
  icloud: 'cloud-outline',
  'square.stack': 'layers-outline',
};

export function Icon({ name, size = 18, color = 'text' }: { name: SFSymbol; size?: number; color?: ThemeColor }) {
  const theme = useTheme();
  return <Ionicons name={WEB_ICONS[name] ?? 'ellipse-outline'} size={size} color={theme[color]} />;
}
