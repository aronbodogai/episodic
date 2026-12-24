import { router } from 'expo-router';
import { Platform } from 'react-native';

import { formatTime, onThisDevice } from '@/components/format';
import { providerLabel } from '@/components/sign-in-options';
import { Group, Row, Screen, Section } from '@/components/ui';
import { usePlexConnected } from '@/hooks/use-plex';
import { accountsConfigured } from '@/services/auth';
import { PLEX_ENABLED, PLUS_ENABLED } from '@/services/config';
import { feedbackAvailable, openReportForm } from '@/services/feedback';
import { regionName } from '@/services/settings';
import { useAppState } from '@/state/app-state';

export default function SettingsScreen() {
  const { settings, account, plus } = useAppState();
  const plexConnected = usePlexConnected();

  return (
    <Screen title="Settings">
      <Section>
        <Group>
          {account ? (
            <Row
              title={account.email ?? 'Your account'}
              subtitle={providerLabel(account)}
              onPress={() => router.push('/account')}
              chevron
            />
          ) : accountsConfigured() ? (
            <Row
              title="Sign in or create an account"
              subtitle={`Optional. Your library stays ${onThisDevice()}.`}
              onPress={() => router.push('/auth')}
              chevron
            />
          ) : (
            <Row title="Guest" subtitle={`Your library is ${onThisDevice()}.`} />
          )}
          {PLUS_ENABLED ? <Row title="Plan" value="Free" onPress={() => router.push('/plans')} chevron /> : null}
        </Group>
      </Section>

      <Section>
        <Group>
          <Row title="Sync" value={plus ? 'Cloud' : 'Nearby'} onPress={() => router.push('/sync')} chevron />
        </Group>
      </Section>

      <Section>
        <Group>
          <Row
            title="Notifications"
            value={`${formatTime(settings.digestHour, settings.digestMinute)} digest`}
            onPress={() => router.push('/notifications')}
            chevron
          />
          <Row title="Region" value={regionName(settings.region)} onPress={() => router.push('/region')} chevron />
          <Row
            title="Title language"
            value={settings.titleLanguage === 'english' ? 'English' : 'Device'}
            onPress={() => router.push('/title-language')}
            chevron
          />
          {PLEX_ENABLED ? (
            <Row title="Plex" value={plexConnected ? 'Connected' : 'Not connected'} onPress={() => router.push('/plex')} chevron />
          ) : null}
        </Group>
      </Section>

      <Section>
        <Group>
          <Row title="Import data" onPress={() => router.push('/import')} chevron />
          <Row
            title="Export data"
            subtitle={Platform.OS === 'web' && !plus ? `Your library is only ${onThisDevice()}. Save a backup now and then.` : undefined}
            onPress={() => router.push('/export')}
            chevron
          />
        </Group>
      </Section>

      <Section>
        <Group>
          {feedbackAvailable() ? <Row title="Send feedback" onPress={() => openReportForm(settings.region)} chevron /> : null}
          <Row title="About & credits" onPress={() => router.push('/about')} chevron />
        </Group>
      </Section>
    </Screen>
  );
}
