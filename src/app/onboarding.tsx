import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Group, Icon, Notice, Poster, Row, Screen, Section, Txt } from '@/components/ui';
import { yearOf } from '@/core/dates';
import { useLibraryActions } from '@/hooks/use-library-actions';
import { useTheme } from '@/hooks/use-theme';
import { regionName } from '@/services/settings';
import { useAppState } from '@/state/app-state';
import { tmdb } from '@/tmdb/client';
import type { TmdbSearchResult } from '@/tmdb/types';

export default function OnboardingScreen() {
  const theme = useTheme();
  const { settings, updateSettings } = useAppState();
  const actions = useLibraryActions();
  const [shows, setShows] = useState<TmdbSearchResult[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    tmdb.trendingTv().then(
      (page) => setShows(page.results.slice(0, 12)),
      (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load trending shows."),
    );
  }, []);

  function toggle(id: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function finish() {
    setSaving(true);
    try {
      for (const show of shows.filter((s) => selected.has(s.id))) {
        await actions.track({
          type: 'tv',
          tmdbId: show.id,
          name: show.name ?? 'Untitled',
          posterPath: show.poster_path,
          year: yearOf(show.first_air_date),
        });
      }
    } finally {
      updateSettings({ onboarded: true });
      setSaving(false);
      // Drop the welcome screen too, so swiping back from the tabs can't reach it.
      if (router.canDismiss()) router.dismissAll();
      router.replace('/');
    }
  }

  return (
    <Screen>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={finish} accessibilityRole="button" hitSlop={8}>
              <Txt color="tint">Skip</Txt>
            </Pressable>
          ),
        }}
      />
      <Txt color="textSecondary">Pick a few shows you watch so Up next has something on day one. You can change this anytime.</Txt>
      {error ? <Notice text={error} tone="error" /> : null}
      <Section title="Trending this week">
        <View style={styles.grid}>
          {shows.map((s) => {
            const isSelected = selected.has(s.id);
            return (
              <Pressable
                key={s.id}
                onPress={() => toggle(s.id)}
                accessibilityRole="checkbox"
                aria-checked={isSelected}
                accessibilityLabel={s.name}
                style={styles.tile}>
                <View style={[styles.posterWrap, isSelected && { borderColor: theme.tint }]}>
                  <Poster path={s.poster_path} title={s.name} width={98} />
                  {isSelected ? (
                    <View style={[styles.tick, { backgroundColor: theme.tint }]}>
                      <Icon name="checkmark" size={12} color="onTint" />
                    </View>
                  ) : null}
                </View>
                <Txt variant="footnote" numberOfLines={1}>
                  {s.name}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </Section>
      <Group>
        <Row title="Region" value={regionName(settings.region)} onPress={() => router.push('/region')} chevron />
      </Group>
      <Button
        title={selected.size > 0 ? `Continue · ${selected.size} selected` : 'Continue'}
        onPress={finish}
        loading={saving}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: 104, gap: 4 },
  posterWrap: { borderWidth: 3, borderColor: 'transparent', borderRadius: 12, padding: 0, alignSelf: 'flex-start' },
  tick: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
