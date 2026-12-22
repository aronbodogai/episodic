import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { StyleSheet, View } from 'react-native';

import { Group, Row, Screen, Section, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { appVersion } from '@/services/diagnostics';

const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? '';
const SUPPORT_URL = process.env.EXPO_PUBLIC_SUPPORT_URL ?? '';

export default function AboutScreen() {
  return (
    <Screen>
      <View style={styles.header}>
        <Image source={require('@/assets/images/icon.png')} style={styles.icon} accessible={false} accessibilityLabel="" />
        <Txt variant="title">Episodic</Txt>
      </View>
      <Section title="Data sources">
        {/* TMDB's terms ask for their logo, smaller than the app's own. Keep the file as TMDB supplies it. */}
        <Image source={require('@/assets/images/tmdb.svg')} style={styles.tmdb} contentFit="contain" accessibilityLabel="TMDB" />
        <Txt>This product uses the TMDB API but is not endorsed or certified by TMDB.</Txt>
        <Txt color="textSecondary">Streaming availability is provided by JustWatch. Links to streaming services use IDs from Wikidata.</Txt>
        {/* TVmaze's data is CC BY-SA 4.0, which asks for credit and a link back. */}
        <Txt color="textSecondary">Episode air times are from TVmaze, licensed under CC BY-SA 4.0.</Txt>
        <Group>
          <Row title="The Movie Database (TMDB)" onPress={() => WebBrowser.openBrowserAsync('https://www.themoviedb.org')} chevron />
          <Row title="JustWatch" onPress={() => WebBrowser.openBrowserAsync('https://www.justwatch.com')} chevron />
          <Row title="TVmaze" onPress={() => WebBrowser.openBrowserAsync('https://www.tvmaze.com')} chevron />
          <Row
            title="CC BY-SA 4.0 license"
            onPress={() => WebBrowser.openBrowserAsync('https://creativecommons.org/licenses/by-sa/4.0/')}
            chevron
          />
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

const styles = StyleSheet.create({
  header: { alignItems: 'center', gap: Spacing.two, paddingTop: Spacing.three },
  icon: { width: 72, height: 72, borderRadius: 16 },
  // The logo file is 273.42 by 35.52.
  tmdb: { width: 128, aspectRatio: 273.42 / 35.52 },
});
