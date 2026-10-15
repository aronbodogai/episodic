import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { playUrl, unavailableReason, type PlexKind } from '@/core/plex';
import { TITLE_STATES, type MediaType, type TitleState } from '@/core/types';
import { usePlex } from '@/hooks/use-plex';
import { useTheme } from '@/hooks/use-theme';
import { PLEX_ENABLED } from '@/services/config';
import { ensureNotificationPermission, reminderSupport } from '@/services/reminders';
import { logoUrl } from '@/tmdb/images';
import type { TmdbProvider } from '@/tmdb/types';

import { stateLabel } from './format';
import { showMenu } from './menu';
import { Icon, Poster, Row, Txt } from './ui';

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

/** Streaming services in the person's region. TMDB requires crediting JustWatch for this data. */
export function Providers({ providers }: { providers: TmdbProvider[] }) {
  const theme = useTheme();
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
        {providers.slice(0, 8).map((p) => (
          <Image
            key={p.provider_id}
            source={{ uri: logoUrl(p.logo_path) ?? undefined }}
            style={[styles.logo, { backgroundColor: theme.backgroundSelected }]}
            accessibilityLabel={p.provider_name}
          />
        ))}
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

const styles = StyleSheet.create({
  header: { flexDirection: 'row', gap: Spacing.three, alignItems: 'flex-start' },
  providers: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  logo: { width: 40, height: 40, borderRadius: 9 },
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
