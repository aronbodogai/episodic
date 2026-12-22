import { Image } from 'expo-image';
import { Children, isValidElement, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { SyncIndicator } from '@/components/sync-indicator';
import { Fonts, MaxContentWidth, Spacing, type ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { posterUrl } from '@/tmdb/images';

export { Icon };

/** The smallest press area, in points: Apple asks for 44, Android for 48. */
const MIN_TARGET = Platform.OS === 'android' ? 48 : 44;

type Variant = 'largeTitle' | 'title' | 'headline' | 'body' | 'subhead' | 'footnote' | 'caption' | 'mono';

const TYPE: Record<Variant, TextStyle> = {
  largeTitle: { fontSize: 32, lineHeight: 38, fontWeight: '700' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  headline: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  subhead: { fontSize: 14, lineHeight: 19 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase' },
  mono: { fontSize: 13, lineHeight: 18, fontFamily: Fonts?.mono },
};

export function Txt({
  variant = 'body',
  color = 'text',
  style,
  children,
  numberOfLines,
}: {
  variant?: Variant;
  color?: ThemeColor;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
}) {
  const theme = useTheme();
  return (
    <Text numberOfLines={numberOfLines} style={[TYPE[variant], { color: theme[color] }, style]}>
      {children}
    </Text>
  );
}

/**
 * A scrolling page. Tab screens pass `title` for a large title under the status bar;
 * stack screens leave it out and use the native header.
 */
export function Screen({
  title,
  headerRight,
  children,
  refreshing,
  onRefresh,
  contentStyle,
}: {
  title?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.screen,
        title ? { paddingTop: insets.top + Spacing.two } : null,
        { paddingBottom: insets.bottom + Spacing.six },
        contentStyle,
      ]}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} /> : undefined}>
      {title ? (
        <View style={styles.titleRow}>
          <Txt variant="largeTitle" style={{ flex: 1 }}>
            {title}
          </Txt>
          {headerRight}
          <SyncIndicator />
        </View>
      ) : null}
      {children}
    </ScrollView>
  );
}

export function Section({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? (
        <Txt variant="caption" color="textSecondary" style={styles.sectionTitle}>
          {title}
        </Txt>
      ) : null}
      {children}
      {footer ? (
        typeof footer === 'string' ? (
          <Txt variant="footnote" color="textSecondary" style={styles.sectionFooter}>
            {footer}
          </Txt>
        ) : (
          footer
        )
      ) : null}
    </View>
  );
}

/** Rows grouped in one rounded block, separated by hairlines. */
export function Group({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[styles.group, { backgroundColor: theme.backgroundElement }, style]}>
      {items.map((child, i) => (
        <View key={child.key ?? i} style={i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.line } : null}>
          {child}
        </View>
      ))}
    </View>
  );
}

/**
 * A list row. `right`, and `left` when `interactiveLeft` is set, sit outside the row's own
 * press area, so buttons and checkboxes in them are never nested inside another button.
 */
export function Row({
  title,
  subtitle,
  value,
  left,
  right,
  onPress,
  onLongPress,
  chevron,
  destructive,
  disabled,
  dimmed,
  hint,
  interactiveLeft,
  numberOfLines = 1,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  value?: string;
  left?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  /** Looks disabled but still takes presses, so it can say why it's unavailable. */
  dimmed?: boolean;
  /** Shown on hover on the web. */
  hint?: string;
  interactiveLeft?: boolean;
  numberOfLines?: number;
}) {
  // react-native-web drops a `title` prop, so the browser tooltip is set on the element itself.
  const tooltip = (node: View | null) => {
    if (hint && Platform.OS === 'web') (node as unknown as HTMLElement | null)?.setAttribute('title', hint);
  };
  const body = (
    <>
      {interactiveLeft ? null : left}
      <View style={{ flex: 1, minWidth: 0 }}>
        {typeof title === 'string' ? (
          <Txt color={destructive ? 'danger' : 'text'} numberOfLines={numberOfLines}>
            {title}
          </Txt>
        ) : (
          title
        )}
        {subtitle ? (
          typeof subtitle === 'string' ? (
            <Txt variant="footnote" color="textSecondary" numberOfLines={2}>
              {subtitle}
            </Txt>
          ) : (
            subtitle
          )
        ) : null}
      </View>
      {value ? (
        <Txt variant="subhead" color="textSecondary" numberOfLines={1}>
          {value}
        </Txt>
      ) : null}
      {chevron ? <Icon name="chevron.right" size={13} color="textSecondary" /> : null}
    </>
  );
  return (
    <View ref={tooltip} style={[styles.row, (disabled || dimmed) && { opacity: 0.45 }]}>
      {interactiveLeft && left ? <View style={styles.rowSide}>{left}</View> : null}
      {onPress || onLongPress ? (
        <Pressable
          onPress={onPress}
          onLongPress={onLongPress}
          disabled={disabled}
          role="button"
          style={({ pressed }) => [styles.rowMain, pressed && { opacity: 0.6 }]}>
          {body}
        </Pressable>
      ) : (
        <View style={styles.rowMain}>{body}</View>
      )}
      {right ? <View style={styles.rowSide}>{right}</View> : null}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  small,
  disabled,
  loading,
  tint,
  style,
}: {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'plain' | 'danger';
  small?: boolean;
  disabled?: boolean;
  loading?: boolean;
  /** The outline and label of a secondary or plain button, in place of the theme's tint, as over an image. */
  tint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const filled = variant === 'primary';
  const color = filled ? theme.onTint : variant === 'danger' ? theme.danger : (tint ?? theme.tint);
  const look = (pressed: boolean) => [
    styles.button,
    small && styles.buttonSmall,
    filled && { backgroundColor: theme.tint },
    variant === 'secondary' && { borderWidth: 1.5, borderColor: color },
    variant === 'danger' && { borderWidth: 1.5, borderColor: theme.danger },
    (pressed || disabled) && { opacity: disabled ? 0.4 : 0.7 },
  ];
  const label = loading ? (
    <ActivityIndicator color={color} />
  ) : (
    <Text style={[TYPE.headline, small && { fontSize: 14 }, { color }]}>{title}</Text>
  );
  // A small button is drawn 36 high inside a 44 high press area. Not `hitSlop`: the web ignores it.
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      style={({ pressed }) => (small ? [styles.smallTarget, style] : [look(pressed), style])}>
      {small ? ({ pressed }) => <View style={look(pressed)}>{label}</View> : label}
    </Pressable>
  );
}

export function Pill({ label, dashed, onPress }: { label: string; dashed?: boolean; onPress?: () => void }) {
  const theme = useTheme();
  const pill = (
    <View style={[styles.pill, { borderColor: theme.textSecondary, borderStyle: dashed ? 'dashed' : 'solid' }]}>
      <Txt variant="footnote" style={{ fontWeight: '600' }}>
        {label}
      </Txt>
    </View>
  );
  return onPress ? <Pressable onPress={onPress}>{pill}</Pressable> : pill;
}

/** Plan badge, for example PLUS on a paid feature. */
export function Badge({ label, filled = true }: { label: string; filled?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.badge, { borderColor: theme.text }, filled && { backgroundColor: theme.text }]}>
      <Text style={[styles.badgeText, { color: filled ? theme.background : theme.text }]}>{label}</Text>
    </View>
  );
}

export function Poster({ path, width = 46, title }: { path: string | null | undefined; width?: number; title?: string }) {
  const theme = useTheme();
  const uri = posterUrl(path, width > 120 ? 'w342' : 'w185');
  const size = { width, height: width * 1.5, borderRadius: Math.max(4, width / 12) };
  if (!uri) {
    return (
      <View style={[size, styles.posterEmpty, { backgroundColor: theme.backgroundSelected }]}>
        <Txt variant="caption" color="textSecondary" numberOfLines={3} style={{ textAlign: 'center', textTransform: 'none' }}>
          {title ?? ''}
        </Txt>
      </View>
    );
  }
  return (
    <Image
      source={{ uri }}
      style={[size, { backgroundColor: theme.backgroundSelected }]}
      contentFit="cover"
      transition={150}
      // The title is always written next to the poster, so a screen reader would say it twice.
      // `alt` itself is ignored by expo-image on the web.
      accessibilityLabel=""
      accessibilityIgnoresInvertColors
    />
  );
}

/** `trackColor` replaces the theme's for a bar over an image. */
export function ProgressBar({ value, trackColor }: { value: number; trackColor?: string }) {
  const theme = useTheme();
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View style={[styles.bar, { backgroundColor: trackColor ?? theme.backgroundSelected }]}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: theme.tint }} />
    </View>
  );
}

export function CheckCircle({
  checked,
  onPress,
  size = 28,
  label,
}: {
  checked: boolean;
  onPress?: () => void;
  size?: number;
  label: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      aria-checked={checked}
      accessibilityLabel={label}
      // Room for a finger around the circle, taken back by the margin so nothing moves.
      style={{ padding: (MIN_TARGET - size) / 2, margin: (size - MIN_TARGET) / 2 }}>
      <View
        style={[
          styles.check,
          { width: size, height: size, borderRadius: size / 2, borderColor: checked ? theme.tint : theme.textSecondary },
          checked && { backgroundColor: theme.tint },
        ]}>
        {checked ? <Icon name="checkmark" size={size * 0.5} color="onTint" /> : null}
      </View>
    </Pressable>
  );
}

export function Segmented<T extends string>({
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
    <View style={[styles.segmented, { backgroundColor: theme.backgroundElement }]}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            aria-selected={selected}
            style={[styles.segment, selected && { backgroundColor: theme.background }]}>
            <Txt variant="subhead" color={selected ? 'text' : 'textSecondary'} style={selected && { fontWeight: '600' }}>
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ToggleRow({
  title,
  subtitle,
  value,
  onValueChange,
  disabled,
  badge,
}: {
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  badge?: string;
}) {
  const theme = useTheme();
  return (
    <Row
      title={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.two }}>
          <Txt numberOfLines={1} style={{ flexShrink: 1 }}>
            {title}
          </Txt>
          {badge ? <Badge label={badge} /> : null}
        </View>
      }
      subtitle={subtitle}
      disabled={disabled}
      right={
        <Switch
          value={value}
          onValueChange={onValueChange}
          disabled={disabled}
          trackColor={{ true: theme.tint, false: theme.backgroundSelected }}
          accessibilityLabel={title}
        />
      }
    />
  );
}

export function Field(props: TextInputProps & { multiline?: boolean; ref?: Ref<TextInput> }) {
  const theme = useTheme();
  return (
    <TextInput
      placeholderTextColor={theme.textSecondary}
      {...props}
      style={[
        styles.field,
        { backgroundColor: theme.backgroundElement, color: theme.text },
        props.multiline && { minHeight: 120, textAlignVertical: 'top' },
        props.style,
      ]}
    />
  );
}

export function EmptyState({
  title,
  message,
  actionTitle,
  onAction,
}: {
  title: string;
  message: string;
  actionTitle?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.empty}>
      <Txt variant="headline" style={{ textAlign: 'center' }}>
        {title}
      </Txt>
      <Txt variant="subhead" color="textSecondary" style={{ textAlign: 'center' }}>
        {message}
      </Txt>
      {actionTitle && onAction ? <Button title={actionTitle} onPress={onAction} small style={{ marginTop: Spacing.two }} /> : null}
    </View>
  );
}

export function Notice({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'error' }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.notice,
        { backgroundColor: theme.backgroundElement, borderColor: tone === 'error' ? theme.danger : theme.line },
      ]}>
      <Txt variant="footnote" color={tone === 'error' ? 'danger' : 'textSecondary'}>
        {text}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  // On wide windows (iPad, a desktop browser) the content stays a readable width, centered.
  screen: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', paddingHorizontal: Spacing.three, gap: Spacing.four },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  section: { gap: Spacing.two },
  sectionTitle: { paddingHorizontal: Spacing.one },
  sectionFooter: { paddingHorizontal: Spacing.one },
  group: { borderRadius: 14, paddingHorizontal: Spacing.three, overflow: 'hidden' },
  // The padding is inside rowMain, so the whole height of a row takes presses, not only its text.
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowMain: { flex: 1, minWidth: 0, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  rowSide: { paddingVertical: 12 },
  button: {
    minHeight: 48,
    borderRadius: 12,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallTarget: { paddingVertical: 4, marginVertical: -4 },
  buttonSmall: { minHeight: 36, borderRadius: 9, paddingHorizontal: 12 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1, alignSelf: 'flex-start' },
  badge: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  badgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.6, fontFamily: Fonts?.mono },
  posterEmpty: { alignItems: 'center', justifyContent: 'center', padding: 4 },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden' },
  check: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  segmented: { flexDirection: 'row', borderRadius: 10, padding: 3, gap: 3 },
  segment: { flex: 1, alignItems: 'center', minHeight: 44, justifyContent: 'center', borderRadius: 8 },
  field: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  empty: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.five, paddingHorizontal: Spacing.four },
  notice: { borderWidth: 1, borderRadius: 12, padding: 12 },
});
