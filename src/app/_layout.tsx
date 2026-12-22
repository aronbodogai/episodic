import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  type ErrorBoundaryProps,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteProvider } from 'expo-sqlite';
import { Platform, useColorScheme } from 'react-native';

import { Bootstrap } from '@/components/bootstrap';
import { CloudSync } from '@/components/cloud-sync';
import { DatabaseGate } from '@/components/database-gate';
import { DatabaseInUse, isDatabaseInUse, isStorageUnavailable, NoStorage } from '@/components/database-in-use';
import { ErrorScreen } from '@/components/error-screen';
import { HomeButton } from '@/components/home-button';
import { MenuHost } from '@/components/menu';
import { SyncIndicator } from '@/components/sync-indicator';
import { Colors } from '@/constants/theme';
import { DATABASE_NAME, migrateDb } from '@/data/db';
import { PLEX_ENABLED, PLUS_ENABLED } from '@/services/config';
import { configureNotificationHandler } from '@/services/reminders';
import { AppStateProvider } from '@/state/app-state';

/**
 * Keeps the tabs under any screen opened directly (a refreshed or shared web URL), so it still
 * has a back button. The released web app loads each screen separately (asyncRoutes in app.json),
 * and there Expo Router can't read this in time, so `homeButton` below stands in.
 */
export const unstable_settings = { anchor: '(tabs)' };

/** Screens that move on by themselves, so a way out of them would only confuse. */
const NO_HOME_BUTTON = ['onboarding', 'auth/callback'];

/** Gives the first screen of the stack a way to the tabs when they aren't under it. */
function homeButton(name: string, isFirst: boolean) {
  const needed = Platform.OS === 'web' && isFirst && !NO_HOME_BUTTON.includes(name);
  return needed ? { headerLeft: () => <HomeButton /> } : {};
}

SplashScreen.preventAutoHideAsync();
configureNotificationHandler();

/** Title pages are where most changes happen, so their header shows when those changes sync. */
const syncHeader = () => <SyncIndicator inHeader />;

/**
 * Catches what DatabaseGate can't prevent: this page got the lock, so whatever still holds the
 * database ignores it, such as a tab opened before the gate existed.
 */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  if (Platform.OS === 'web' && isDatabaseInUse(props.error)) {
    return <DatabaseInUse stuck onUseHere={() => window.location.reload()} />;
  }
  if (Platform.OS === 'web' && isStorageUnavailable(props.error)) {
    return <NoStorage onRetry={() => window.location.reload()} />;
  }
  return <ErrorScreen {...props} />;
}

export default function RootLayout() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'dark' ? 'dark' : 'light'];
  const navTheme = scheme === 'dark' ? DarkTheme : DefaultTheme;

  return (
    <ThemeProvider value={{ ...navTheme, colors: { ...navTheme.colors, primary: colors.tint, background: colors.background } }}>
      <DatabaseGate>
        <SQLiteProvider databaseName={DATABASE_NAME} onInit={migrateDb}>
          <AppStateProvider>
            <Bootstrap />
            <CloudSync />
            <MenuHost />
            <Stack
              screenOptions={({ navigation, route }) => ({
                headerBackButtonDisplayMode: 'minimal',
                ...homeButton(route.name, navigation.getState().routes[0]?.key === route.key),
              })}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="welcome" options={{ headerShown: false, gestureEnabled: false }} />
              <Stack.Screen name="onboarding" options={{ title: 'Pick shows' }} />
              <Stack.Screen name="tv/[id]/index" options={{ title: '', headerRight: syncHeader }} />
              <Stack.Screen name="tv/[id]/season/[season]" options={{ title: 'Season', headerRight: syncHeader }} />
              <Stack.Screen name="movie/[id]" options={{ title: '', headerRight: syncHeader }} />
              <Stack.Screen name="collection/[id]" options={{ title: '', headerRight: syncHeader }} />
              <Stack.Screen name="franchise/[id]" options={{ title: '', headerRight: syncHeader }} />
              <Stack.Screen name="sync/index" options={{ title: 'Sync' }} />
              <Stack.Screen name="sync/nearby" options={{ title: 'Nearby sync' }} />
              <Stack.Protected guard={PLUS_ENABLED}>
                <Stack.Screen name="plans" options={{ title: 'Plans' }} />
              </Stack.Protected>
              <Stack.Screen name="export" options={{ title: 'Export data', presentation: 'modal' }} />
              <Stack.Screen name="import" options={{ title: 'Import' }} />
              <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
              <Stack.Screen name="region" options={{ title: 'Region' }} />
              <Stack.Protected guard={PLEX_ENABLED}>
                <Stack.Screen name="plex" options={{ title: 'Plex' }} />
              </Stack.Protected>
              <Stack.Screen name="title-language" options={{ title: 'Title language' }} />
              <Stack.Screen name="feedback/index" options={{ title: 'Send feedback', presentation: 'modal' }} />
              <Stack.Screen name="about" options={{ title: 'About & credits' }} />
              <Stack.Screen name="auth/index" options={{ title: 'Sign in' }} />
              <Stack.Screen name="auth/email" options={{ title: 'Sign in' }} />
              <Stack.Screen name="auth/verify" options={{ title: 'Confirm email' }} />
              <Stack.Screen name="auth/reset" options={{ title: 'Reset password' }} />
              <Stack.Screen name="auth/callback" options={{ title: 'Sign in', headerBackVisible: false }} />
              <Stack.Screen name="account" options={{ title: 'Account' }} />
              <Stack.Screen name="passkeys" options={{ title: 'Passkeys' }} />
            </Stack>
          </AppStateProvider>
        </SQLiteProvider>
      </DatabaseGate>
    </ThemeProvider>
  );
}
