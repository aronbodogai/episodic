import { useSQLiteContext } from 'expo-sqlite';

import { goBack } from '@/components/nav';
import { Group, Icon, Row, Screen, Section } from '@/components/ui';
import type { TitleLanguage } from '@/core/title-language';
import { refreshStale } from '@/services/refresh';
import { useAppState } from '@/state/app-state';

const OPTIONS: { value: TitleLanguage; title: string; subtitle: string }[] = [
  { value: 'device', title: 'Device language', subtitle: 'Titles as TMDB has them in your language' },
  { value: 'english', title: 'English', subtitle: 'English titles, such as anime in English instead of Japanese' },
];

export default function TitleLanguageScreen() {
  const db = useSQLiteContext();
  const { settings, updateSettings, libraryChanged } = useAppState();

  function choose(value: TitleLanguage) {
    if (value === settings.titleLanguage) return goBack('/settings');
    updateSettings({ titleLanguage: value });
    // Titles are stored when fetched, so fetch them again in the new language.
    refreshStale(db, settings.region, { force: true })
      .then(() => libraryChanged())
      .catch(() => {});
    goBack('/settings');
  }

  return (
    <Screen>
      <Section footer="Titles TMDB has no translation for in your language show in English either way.">
        <Group>
          {OPTIONS.map((o) => (
            <Row
              key={o.value}
              title={o.title}
              subtitle={o.subtitle}
              onPress={() => choose(o.value)}
              right={o.value === settings.titleLanguage ? <Icon name="checkmark" color="tint" /> : undefined}
            />
          ))}
        </Group>
      </Section>
    </Screen>
  );
}
