import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { stateLabel } from '@/components/format';
import { EmptyState, Poster, ProgressBar, Screen, Segmented, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { toDateString } from '@/core/dates';
import { showProgress } from '@/core/progress';
import { TITLE_STATES, type MediaType, type TitleState } from '@/core/types';
import { allEpisodes } from '@/data/cache';
import { activeTitles, allWatched } from '@/data/library';
import { useTheme } from '@/hooks/use-theme';
import { useLibraryQuery } from '@/state/app-state';

/** Movies are on the watchlist, watched or dropped; "watching" only applies to shows. */
function statesFor(type: MediaType): readonly TitleState[] {
  return type === 'tv' ? TITLE_STATES : TITLE_STATES.filter((s) => s !== 'watching');
}

export default function LibraryScreen() {
  const theme = useTheme();
  const [type, setType] = useState<MediaType>('tv');
  const [state, setState] = useState<TitleState>('watching');
  const today = toDateString(new Date());

  const { data } = useLibraryQuery(async (db) => {
    const titles = await activeTitles(db);
    const episodes = await allEpisodes(db);
    const watched = await allWatched(db);
    return titles.map((t) => {
      if (t.type !== 'tv') return { title: t, progress: null };
      const p = showProgress(episodes.get(t.tmdbId) ?? [], watched.get(t.tmdbId) ?? new Set(), today);
      return { title: t, progress: p.airedCount > 0 ? { watched: p.watchedCount, aired: p.airedCount } : null };
    });
  }, today);

  const ofType = (data ?? []).filter((d) => d.title.type === type);
  const shown = ofType.filter((d) => d.title.state === state);
  const states = statesFor(type);

  // Land on a filter that has something in it, so switching tabs never looks empty by accident.
  function switchType(next: MediaType) {
    const options = statesFor(next);
    const withItems = options.find((s) => (data ?? []).some((d) => d.title.type === next && d.title.state === s));
    setType(next);
    setState(withItems ?? options[0]);
  }

  return (
    <Screen title="Library">
      <Segmented
        options={[
          { value: 'tv', label: 'Shows' },
          { value: 'movie', label: 'Movies' },
        ]}
        value={type}
        onChange={switchType}
      />
      <View style={styles.filters}>
        {states.map((s) => {
          const selected = s === state;
          const count = ofType.filter((d) => d.title.state === s).length;
          return (
            <Pressable
              key={s}
              onPress={() => setState(s)}
              accessibilityRole="tab"
              aria-selected={selected}
              style={[
                styles.filter,
                { borderColor: theme.line },
                selected && { backgroundColor: theme.text, borderColor: theme.text },
              ]}>
              <Txt variant="headline" color={selected ? 'background' : 'text'}>
                {count}
              </Txt>
              <Txt variant="footnote" color={selected ? 'background' : 'textSecondary'}>
                {stateLabel(s, type)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      {data && shown.length === 0 ? (
        <EmptyState
          title={`No ${type === 'tv' ? 'shows' : 'movies'} here`}
          message="Use Search to add some, or pick another filter."
        />
      ) : null}
      <View style={styles.grid}>
        {shown.map(({ title, progress }) => (
          <Pressable
            key={title.tmdbId}
            style={styles.tile}
            onPress={() => router.push(title.type === 'tv' ? `/tv/${title.tmdbId}` : `/movie/${title.tmdbId}`)}
            accessibilityRole="button"
            accessibilityLabel={title.name}>
            <Poster path={title.posterPath} title={title.name} width={104} />
            {progress ? <ProgressBar value={progress.watched / progress.aired} /> : null}
            <Txt variant="footnote" numberOfLines={1}>
              {title.name}
            </Txt>
            <Txt variant="mono" color="textSecondary" numberOfLines={1} style={{ fontSize: 11 }}>
              {progress
                ? `${progress.watched}/${progress.aired}`
                : title.rating
                  ? `★ ${title.rating}`
                  : (title.year ?? '')}
            </Txt>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', gap: Spacing.two },
  filter: { flex: 1, alignItems: 'center', borderWidth: 1, borderRadius: 10, paddingVertical: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: 104, gap: 4 },
});
