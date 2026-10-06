import { Redirect } from 'expo-router';

import AppTabs from '@/components/app-tabs';
import { useAppState } from '@/state/app-state';

export default function TabsLayout() {
  const { settings } = useAppState();
  if (!settings.onboarded) return <Redirect href="/welcome" />;
  return <AppTabs />;
}
