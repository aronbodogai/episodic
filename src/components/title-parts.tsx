import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { Spacing, WideContentWidth } from '@/constants/theme';
import { playUrl, unavailableReason, type PlexKind } from '@/core/plex';
import { TITLE_STATES, type MediaType, type TitleState } from '@/core/types';
import { directLink, wantedProperties } from '@/core/watch-links';
import { usePlex } from '@/hooks/use-plex';
import { useTheme } from '@/hooks/use-theme';
import { PLEX_ENABLED } from '@/services/config';
import { feedbackAvailable, openReportForm } from '@/services/feedback';
import { ensureNotificationPermission, reminderSupport } from '@/services/reminders';
import { useAppState } from '@/state/app-state';
import { backdropUrl, logoUrl } from '@/tmdb/images';
import type { TmdbRegionProviders } from '@/tmdb/types';
import { wikidata } from '@/wikidata/client';

import { stateLabel } from './format';
import { showMenu } from './menu';
import { Button, Group, Icon, Poster, ProgressBar, Row, Txt } from './ui';

export function TitleHeader({
  name,
  posterPath,
  meta,
  status,
}: {
  name: string;
  posterPath: string | null | undefined;
  meta: string;
  status?: string | null;
}) {
  return (
    <View style={styles.header}>
      <Poster path={posterPath} title={name} width={96} />
      <View style={{ flex: 1, gap: Spacing.one }}>
        <Txt variant="title">{name}</Txt>
        <Txt variant="subhead" color="textSecondary">
          {meta}
        </Txt>
        {status ? (
          <Txt variant="footnote" style={{ fontWeight: '600' }}>
            {status}
          </Txt>
        ) : null}
      </View>
    </View>
  );
}

/** Opens the feedback form with the show or movie filled in. */
export function ReportRow({ type, tmdbId, name }: { type: MediaType; tmdbId: number; name: string }) {
  const { settings } = useAppState();
  if (!feedbackAvailable()) return null;
  const about = `${name || 'Untitled'} (${type}/${tmdbId})`;
  return (
    <Group>
      <Row title="Report a problem" onPress={() => openReportForm(settings.region, about)} chevron />
    </Group>
  );
}

export interface HeroAction {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}

/**
 * The title page's header on wide windows: poster, name and overview over the backdrop, with
 * buttons below, the first one filled. Over a backdrop the text is light whatever the theme.
 */
export function TitleHero({
  name,
  posterPath,
  backdropPath,
  meta,
  status,
  overview,
  progress,
  actions = [],
}: {
  name: string;
  posterPath: string | null | undefined;
  backdropPath: string | null | undefined;
  meta: string;
  status?: string | null;
  overview?: string | null;
  /** How much of it has been watched, from 0 to 1, with a label such as "12 of 16 episodes watched". */
  progress?: { value: number; label: string };
  actions?: readonly HeroAction[];
}) {
  const theme = useTheme();
  const backdrop = backdropUrl(backdropPath, 'w1280');
  const ink = backdrop
    ? { text: '#FFFFFF', secondary: 'rgba(255, 255, 255, 0.78)', track: 'rgba(255, 255, 255, 0.24)', surface: '#16181D' }
    : { text: theme.text, secondary: theme.textSecondary, track: undefined, surface: theme.backgroundElement };
  return (
    <View style={[styles.hero, { backgroundColor: ink.surface }]}>
      {backdrop ? (
        <>
          <Image source={{ uri: backdrop }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} accessible={false} accessibilityLabel="" />
          <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        </>
      ) : null}
      <Poster path={posterPath} title={name} width={200} />
      <View style={styles.heroText}>
        <Txt variant="largeTitle" style={{ color: ink.text }}>
          {name}
        </Txt>
        <Txt variant="subhead" style={{ color: ink.secondary }}>
          {meta}
        </Txt>
        {status ? (
          <Txt variant="subhead" style={{ color: ink.text, fontWeight: '600' }}>
            {status}
          </Txt>
        ) : null}
        {overview ? <Txt style={[styles.overview, { color: ink.secondary }]}>{overview}</Txt> : null}
        {progress ? (
          <View style={styles.heroProgress}>
            <ProgressBar value={progress.value} trackColor={ink.track} />
            <Txt variant="footnote" style={{ color: ink.secondary }}>
              {progress.label}
            </Txt>
          </View>
        ) : null}
        {actions.length > 0 ? (
          <View style={styles.heroActions}>
            {actions.map((a, i) => (
              <Button
                key={a.title}
                title={a.title}
                onPress={a.onPress}
                loading={a.loading}
                disabled={a.disabled}
                variant={i === 0 ? 'primary' : 'secondary'}
                tint={ink.text}
                style={styles.heroButton}
              />
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The wide title page's body: the main column, and a narrower one beside it. */
export function TitleColumns({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <View style={styles.columns}>
      <View style={styles.mainColumn}>{main}</View>
      <View style={styles.sideColumn}>{side}</View>
    </View>
  );
}

/** `Screen`'s `contentStyle` for the wide title page. */
export const wideTitleScreen = { maxWidth: WideContentWidth, paddingHorizontal: Spacing.five, paddingTop: Spacing.four };

/**
 * Streaming services in the person's region. TMDB requires crediting JustWatch for this data. A logo opens the
 * title on that service when Wikidata knows its ID there, and TMDB's watch page for the region otherwise.
 */
export function Providers({
  type,
  tmdbId,
  region,
  watch,
}: {
  type: MediaType;
  tmdbId: number;
  region: string;
  watch: TmdbRegionProviders | undefined;
}) {
  const theme = useTheme();
  const providers = (watch?.flatrate ?? []).slice(0, 8);
  const properties = wantedProperties(
    type,
    providers.map((p) => p.provider_id),
  ).join(',');
  // Kept with the title it's for, so another title's IDs never show while its own load.
  const lookupKey = `${type}:${tmdbId}:${properties}`;
  const [found, setFound] = useState<{ key: string; ids: Record<string, string> } | null>(null);
  const ids = found?.key === lookupKey ? found.ids : {};
  useEffect(() => {
    if (!properties) return;
    let cancelled = false;
    wikidata.streamingIds(type, tmdbId, properties.split(',')).then((result) => {
      if (!cancelled) setFound({ key: `${type}:${tmdbId}:${properties}`, ids: result });
    });
    return () => {
      cancelled = true;
    };
  }, [type, tmdbId, properties]);

  if (providers.length === 0) {
    return (
      <Txt variant="footnote" color="textSecondary">
        Not streaming in your region right now.
      </Txt>
    );
  }
  return (
    <View style={{ gap: Spacing.two }}>
      <View style={styles.providers}>
        {providers.map((p) => {
          const url = directLink(type, p.provider_id, region, ids) ?? watch?.link;
          const logo = (
            <Image
              source={{ uri: logoUrl(p.logo_path) ?? undefined }}
              style={[styles.logo, { backgroundColor: theme.backgroundSelected }]}
              accessibilityLabel={url ? '' : p.provider_name}
            />
          );
          if (!url) return <View key={p.provider_id}>{logo}</View>;
          return (
            <Pressable
              key={p.provider_id}
              accessibilityRole="link"
              accessibilityLabel={`Watch on ${p.provider_name}`}
              onPress={() => Linking.openURL(url).catch(() => showMenu(`Couldn't open ${p.provider_name}`))}
              style={({ pressed }) => pressed && { opacity: 0.6 }}>
              {logo}
            </Pressable>
          );
        })}
      </View>
      <Txt variant="footnote" color="textSecondary">
        Streaming data: JustWatch
      </Txt>
    </View>
  );
}

export function chooseState(type: MediaType, current: TitleState, onPick: (state: TitleState) => void, onRemove: () => void) {
  showMenu('Status', undefined, [
    ...TITLE_STATES.filter((s) => s !== current).map((s) => ({ text: stateLabel(s, type), onPress: () => onPick(s) })),
    { text: 'Remove from library', style: 'destructive' as const, onPress: onRemove },
    { text: 'Cancel', style: 'cancel' as const },
  ]);
}

/** Turning a reminder on is when the system asks for notification permission, never earlier. */
export async function confirmReminders(): Promise<boolean> {
  const granted = await ensureNotificationPermission();
  if (granted) return true;
  const support = reminderSupport();
  if (support === 'install') {
    showMenu('Add Episodic to your Home Screen', 'On iPhone and iPad, reminders work in the Home Screen version: tap Share, then Add to Home Screen, and open it from there.');
  } else if (support === 'unsupported') {
    showMenu("This browser can't show reminders", 'Try Chrome, Edge, Firefox or Safari.');
  } else if (Platform.OS === 'web') {
    showMenu('Notifications are blocked', "Allow notifications for this site in your browser's site settings to get reminders.");
  } else {
    showMenu('Notifications are off', `Turn on notifications for Episodic in ${Platform.OS === 'android' ? 'Android' : 'iOS'} Settings to get reminders.`, [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
  }
  return false;
}

export function StarRating({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  return (
    <View style={styles.stars} accessibilityRole="adjustable" accessibilityLabel={`Rating ${value ?? 0} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => {
        const v = value ?? 0;
        const name = v >= i ? 'star.fill' : v >= i - 0.5 ? 'star.leadinghalf.filled' : 'star';
        return (
          <Pressable
            key={i}
            hitSlop={6}
            accessibilityLabel={`${i} stars`}
            // Tapping the same star again takes off half a star; tapping half a star clears it.
            onPress={() => onChange(v === i ? i - 0.5 : v === i - 0.5 && i === 1 ? null : i)}>
            <Icon name={name} size={26} color="tint" />
          </Pressable>
        );
      })}
    </View>
  );
}

const SCRIM = 'linear-gradient(90deg, rgba(8, 9, 12, 0.94) 0%, rgba(8, 9, 12, 0.72) 50%, rgba(8, 9, 12, 0.3) 100%)';

const styles = StyleSheet.create({
  header: { flexDirection: 'row', gap: Spacing.three, alignItems: 'flex-start' },
  hero: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.five,
    minHeight: 380,
    padding: Spacing.five,
    borderRadius: 20,
    overflow: 'hidden',
  },
  // Darkest behind the text, letting the backdrop show on the far side. The web has no `experimental_` name for it.
  scrim: Platform.OS === 'web' ? ({ backgroundImage: SCRIM } as ViewStyle) : { experimental_backgroundImage: SCRIM },
  heroText: { flex: 1, minWidth: 0, gap: Spacing.two },
  overview: { maxWidth: 680, marginTop: Spacing.one },
  heroProgress: { gap: 6, maxWidth: 360, marginTop: Spacing.two },
  heroActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: Spacing.two },
  heroButton: { minWidth: 200 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.five },
  mainColumn: { flex: 1, minWidth: 0, gap: Spacing.four },
  sideColumn: { width: 340, gap: Spacing.four },
  providers: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  logo: { width: 44, height: 44, borderRadius: 9 },
  stars: { flexDirection: 'row', gap: Spacing.two },
});

/**
 * "Play on Plex": opens the title in Plex when a connected server has it.
 * Greyed out when Plex isn't connected or the title isn't on any server, and says which.
 * Hidden unless Plex is turned on (PLEX_ENABLED).
 */
export function PlexRow(props: { kind: PlexKind; tmdbId: number }) {
  return PLEX_ENABLED ? <PlexButton {...props} /> : null;
}

function PlexButton({ kind, tmdbId }: { kind: PlexKind; tmdbId: number }) {
  const plex = usePlex(kind, tmdbId);
  if (plex.status === 'available') {
    return (
      <Row
        title="Play on Plex"
        subtitle="On one of your servers"
        onPress={() => Linking.openURL(playUrl(plex.item)).catch(() => showMenu("Couldn't open Plex"))}
        chevron
      />
    );
  }
  const reason = unavailableReason(plex.status);
  return (
    <Row
      title="Play on Plex"
      subtitle={reason}
      hint={reason}
      dimmed
      onPress={() =>
        plex.status === 'disconnected'
          ? showMenu('Plex', reason, [{ text: 'Not now', style: 'cancel' }, { text: 'Connect Plex', onPress: () => router.push('/plex') }])
          : showMenu('Plex', reason)
      }
    />
  );
}
