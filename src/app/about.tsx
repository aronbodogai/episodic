import * as WebBrowser from 'expo-web-browser';

import { Group, Row, Screen, Section, Txt } from '@/components/ui';
import { appVersion } from '@/services/diagnostics';

const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? '';
const SUPPORT_URL = process.env.EXPO_PUBLIC_SUPPORT_URL ?? '';

export default function AboutScreen() {
  return (
    <Screen>
      <Section title="Data sources">
        {/* TMDB's terms require their logo here: add it from https://www.themoviedb.org/about/logos-attribution */}
        <Txt>This product uses the TMDB API but is not endorsed or certified by TMDB.</Txt>
        <Txt color="textSecondary">Streaming availability is provided by JustWatch.</Txt>
        <Group>
          <Row title="The Movie Database (TMDB)" onPress={() => WebBrowser.openBrowserAsync('https://www.themoviedb.org')} chevron />
          <Row title="JustWatch" onPress={() => WebBrowser.openBrowserAsync('https://www.justwatch.com')} chevron />
        </Group>
      </Section>
      <Section>
        <Group>
          {PRIVACY_URL ? <Row title="Privacy policy" onPress={() => WebBrowser.openBrowserAsync(PRIVACY_URL)} chevron /> : null}
          {SUPPORT_URL ? <Row title="Support" onPress={() => WebBrowser.openBrowserAsync(SUPPORT_URL)} chevron /> : null}
          <Row title="Version" value={appVersion()} />
        </Group>
      </Section>
    </Screen>
  );
}
