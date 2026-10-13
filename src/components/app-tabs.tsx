import type { AndroidSymbol, SFSymbol } from 'expo-symbols';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Platform } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

/** SF Symbols on iOS, Material Symbols on Android. Returns the element itself, which NativeTabs looks for. */
function icon(sf: SFSymbol, md: AndroidSymbol) {
  return Platform.OS === 'ios' ? <NativeTabs.Trigger.Icon sf={sf} /> : <NativeTabs.Trigger.Icon md={md} />;
}

export default function AppTabs() {
  const theme = useTheme();
  return (
    <NativeTabs tintColor={theme.tint}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Up next</NativeTabs.Trigger.Label>
        {icon('play.rectangle.on.rectangle', 'play_circle')}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="upcoming">
        <NativeTabs.Trigger.Label>Upcoming</NativeTabs.Trigger.Label>
        {icon('calendar', 'calendar_month')}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="stats">
        <NativeTabs.Trigger.Label>Time Machine</NativeTabs.Trigger.Label>
        {icon('clock.arrow.circlepath', 'history')}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search">
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        {icon('magnifyingglass', 'search')}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="library">
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
        {icon('square.grid.2x2', 'grid_view')}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        {icon('gearshape', 'settings')}
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
