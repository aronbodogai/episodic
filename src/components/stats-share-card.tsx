import { forwardRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { formatDuration, type Stats } from '@/core/stats';
import { useTheme } from '@/hooks/use-theme';

/** The picture people share. A fixed look in both color schemes, so it reads the same wherever it lands. */
export const ShareCard = forwardRef<View, { stats: Stats; label: string }>(function ShareCard({ stats, label }, ref) {
  const theme = useTheme();
  const top = stats.topShows[0];
  const ink = theme.onTint;
  return (
    <View ref={ref} collapsable={false} style={[styles.card, { backgroundColor: theme.tint }]}>
      <Txt variant="caption" style={{ color: ink, opacity: 0.8 }}>
        Episodic Time Machine · {label}
      </Txt>
      <View style={{ gap: Spacing.one }}>
        <Txt variant="largeTitle" style={{ color: ink, fontSize: 44, lineHeight: 50 }}>
          {formatDuration(stats.totalMinutes)}
        </Txt>
        <Txt variant="body" style={{ color: ink, opacity: 0.9 }}>
          of shows and movies
        </Txt>
      </View>
      <View style={{ gap: Spacing.one }}>
        <Txt variant="headline" style={{ color: ink }}>
          {stats.episodeCount.toLocaleString()} episodes · {stats.movieCount.toLocaleString()} movies
        </Txt>
        {top ? (
          <Txt variant="subhead" style={{ color: ink, opacity: 0.9 }} numberOfLines={1}>
            Most watched: {top.name}
          </Txt>
        ) : null}
        {stats.streaks.longest > 1 ? (
          <Txt variant="subhead" style={{ color: ink, opacity: 0.9 }}>
            Longest streak: {stats.streaks.longest} days
          </Txt>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: { borderRadius: 20, padding: Spacing.four, gap: Spacing.five, aspectRatio: 1, width: '100%', maxWidth: 360, alignSelf: 'center', justifyContent: 'space-between' },
});
