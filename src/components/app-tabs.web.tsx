import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet, useWindowDimensions, View, type ColorValue } from 'react-native';

import { Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** From this width the tabs move into a sidebar, as in a desktop app. Narrower windows keep the phone's tab bar. */
const SIDEBAR_FROM = 768;
const SIDEBAR_WIDTH = 248;
/** Room above the tabs for the app's name. */
const BRAND_HEIGHT = 76;

function tabIcon(name: ComponentProps<typeof Ionicons>['name']) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={color} size={size} />;
  };
}

/** The sidebar's background, with the app's icon and name above the tabs. */
function SidebarBackground() {
  const theme = useTheme();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]}>
      <View style={styles.brand}>
        <Image source={require('@/assets/images/icon.png')} style={styles.brandIcon} accessible={false} accessibilityLabel="" />
        <Txt variant="title">Episodic</Txt>
      </View>
    </View>
  );
}

/** Native tabs are iOS and Android only; the web build uses JavaScript tabs. */
export default function AppTabs() {
  const theme = useTheme();
  const sidebar = useWindowDimensions().width >= SIDEBAR_FROM;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.tint,
        tabBarInactiveTintColor: theme.textSecondary,
        ...(sidebar
          ? {
              tabBarPosition: 'left',
              tabBarVariant: 'material',
              tabBarBackground: () => <SidebarBackground />,
              tabBarStyle: { width: SIDEBAR_WIDTH, minWidth: SIDEBAR_WIDTH, paddingTop: BRAND_HEIGHT, borderColor: theme.line },
            }
          : { tabBarStyle: { backgroundColor: theme.background, borderColor: theme.line } }),
      }}>
      <Tabs.Screen name="index" options={{ title: 'Up next', tabBarIcon: tabIcon('play-circle-outline') }} />
      <Tabs.Screen name="upcoming" options={{ title: 'Upcoming', tabBarIcon: tabIcon('calendar-outline') }} />
      <Tabs.Screen name="stats" options={{ title: 'Time Machine', tabBarIcon: tabIcon('time-outline') }} />
      <Tabs.Screen name="search" options={{ title: 'Search', tabBarIcon: tabIcon('search-outline') }} />
      <Tabs.Screen name="library" options={{ title: 'Library', tabBarIcon: tabIcon('grid-outline') }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: tabIcon('settings-outline') }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, height: BRAND_HEIGHT, paddingHorizontal: Spacing.four },
  brandIcon: { width: 32, height: 32, borderRadius: 8 },
});
