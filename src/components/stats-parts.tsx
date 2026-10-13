import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { addDays, fromDateString, toDateString } from '@/core/dates';
import { formatDuration } from '@/core/stats';
import { useTheme } from '@/hooks/use-theme';

/** The small building blocks of the Time Machine screen. */

/** A row of chips, one selected: the year filter. */
export function Chips<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: Spacing.two }}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            aria-selected={selected}
            style={[styles.chip, { backgroundColor: selected ? theme.tint : theme.backgroundElement }]}>
            <Txt variant="subhead" style={{ fontWeight: '600', color: selected ? theme.onTint : theme.text }}>
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** A big number with a label, in a tinted block. */
export function Hero({ minutes, tvMinutes, movieMinutes }: { minutes: number; tvMinutes: number; movieMinutes: number }) {
  const theme = useTheme();
  const tvShare = minutes > 0 ? tvMinutes / minutes : 0;
  const hours = Math.round(minutes / 60);
  return (
    <View style={[styles.hero, { backgroundColor: theme.tint }]}>
      <Txt variant="caption" style={{ color: theme.onTint, opacity: 0.8 }}>
        Total watch time
      </Txt>
      <Txt variant="largeTitle" style={{ color: theme.onTint, fontSize: 40, lineHeight: 46 }}>
        {formatDuration(minutes)}
      </Txt>
      <Txt variant="subhead" style={{ color: theme.onTint, opacity: 0.85 }}>
        {hours.toLocaleString()} hours in all
      </Txt>
      <View style={styles.split}>
        <View style={{ flex: Math.max(tvShare, 0.001), backgroundColor: theme.onTint, opacity: 0.95 }} />
        <View style={{ flex: Math.max(1 - tvShare, 0.001), backgroundColor: theme.onTint, opacity: 0.35 }} />
      </View>
      <View style={styles.splitLabels}>
        <Txt variant="footnote" style={{ color: theme.onTint }}>
          Shows {formatDuration(tvMinutes)}
        </Txt>
        <Txt variant="footnote" style={{ color: theme.onTint }}>
          Movies {formatDuration(movieMinutes)}
        </Txt>
      </View>
    </View>
  );
}

export function Tiles({ items }: { items: readonly { label: string; value: string }[] }) {
  const theme = useTheme();
  return (
    <View style={styles.tiles}>
      {items.map((item) => (
        <View key={item.label} style={[styles.tile, { backgroundColor: theme.backgroundElement }]}>
          <Txt variant="title">{item.value}</Txt>
          <Txt variant="caption" color="textSecondary">
            {item.label}
          </Txt>
        </View>
      ))}
    </View>
  );
}

/** A label, a bar as long as `fraction` of the row, and a value. */
export function BarRow({ label, fraction, value }: { label: string; fraction: number; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.barRow}>
      <View style={styles.barHead}>
        <Txt variant="subhead" numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </Txt>
        <Txt variant="subhead" color="textSecondary">
          {value}
        </Txt>
      </View>
      <View style={[styles.track, { backgroundColor: theme.backgroundSelected }]}>
        <View style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%`, height: '100%', backgroundColor: theme.tint }} />
      </View>
    </View>
  );
}

/** Vertical bars with a caption under each: weekdays, or half-star ratings. */
export function Columns({ items, height = 72 }: { items: readonly { label: string; value: number }[]; height?: number }) {
  const theme = useTheme();
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <View style={[styles.columns, { height: height + 20 }]}>
      {items.map((item, i) => (
        <View key={i} style={styles.column}>
          <View style={{ height, justifyContent: 'flex-end', width: '100%' }}>
            <View
              style={{
                height: Math.max(item.value > 0 ? 3 : 1, (item.value / max) * height),
                backgroundColor: item.value > 0 ? theme.tint : theme.backgroundSelected,
                borderRadius: 3,
              }}
            />
          </View>
          <Txt variant="caption" color="textSecondary" style={{ textTransform: 'none', fontSize: 10 }}>
            {item.label}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const HEAT_ALPHA = ['55', '88', 'BB', 'FF'] as const;

/** One square per day, a column per week, the busiest days in the strongest tint. */
export function Heatmap({ perDay, today, weeks }: { perDay: ReadonlyMap<string, number>; today: string; weeks: number }) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const gap = 3;
  const cell = Math.max(4, Math.min(18, (width - gap * (weeks - 1)) / weeks));

  // Weeks run Monday to Sunday and the last column holds today.
  const todayDow = (fromDateString(today).getDay() + 6) % 7;
  const lastMonday = addDays(today, -todayDow);
  const firstMonday = addDays(lastMonday, -7 * (weeks - 1));
  const values = [...perDay.values()].filter((v) => v > 0).sort((a, b) => a - b);
  const level = (v: number) => {
    if (v <= 0 || values.length === 0) return -1;
    const rank = values.findIndex((x) => x >= v) / values.length;
    return rank < 0.25 ? 0 : rank < 0.5 ? 1 : rank < 0.75 ? 2 : 3;
  };

  const columns = Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const date = addDays(firstMonday, w * 7 + d);
      return date > today ? null : { date, minutes: perDay.get(date) ?? 0 };
    }),
  );

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ flexDirection: 'row', gap }} accessibilityLabel="Watching activity by day">
      {width > 0
        ? columns.map((col, w) => (
            <View key={w} style={{ gap }}>
              {col.map((day, d) => {
                const l = day ? level(day.minutes) : -1;
                return (
                  <View
                    key={d}
                    style={{
                      width: cell,
                      height: cell,
                      borderRadius: Math.max(1, cell / 5),
                      backgroundColor: !day ? 'transparent' : l < 0 ? theme.backgroundSelected : `${theme.tint}${HEAT_ALPHA[l as 0 | 1 | 2 | 3]}`,
                    }}
                  />
                );
              })}
            </View>
          ))
        : null}
    </View>
  );
}

export function monthLabel(month: string): string {
  return fromDateString(`${month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function dayLabel(date: string): string {
  return fromDateString(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const todayString = () => toDateString(new Date());

const styles = StyleSheet.create({
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  hero: { borderRadius: 18, padding: Spacing.four, gap: Spacing.one },
  split: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', marginTop: Spacing.three },
  splitLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: Spacing.one },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  tile: { flexGrow: 1, flexBasis: '45%', borderRadius: 14, padding: Spacing.three, gap: Spacing.half },
  barRow: { gap: 6, paddingVertical: Spacing.two },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  columns: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  column: { flex: 1, alignItems: 'center', gap: 4 },
});
