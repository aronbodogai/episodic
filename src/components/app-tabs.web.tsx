import { Tabs } from 'expo-router';

import { useTheme } from '@/hooks/use-theme';

/** Native tabs are iOS and Android only; the web build uses JavaScript tabs. */
export default function AppTabs() {
  const theme = useTheme();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: theme.tint }}>
      <Tabs.Screen name="index" options={{ title: 'Up next' }} />
      <Tabs.Screen name="upcoming" options={{ title: 'Upcoming' }} />
      <Tabs.Screen name="search" options={{ title: 'Search' }} />
      <Tabs.Screen name="library" options={{ title: 'Library' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
    </Tabs>
  );
}
