import { useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';

import { formatDate } from '@/components/format';
import { showMenu } from '@/components/menu';
import { Button, Group, Notice, Row, Screen, Section, Txt } from '@/components/ui';
import { usePlexConnected } from '@/hooks/use-plex';
import { beginPlexLogin, disconnectPlex, plexAccount, plexIndexSummary, refreshPlexIndex } from '@/services/plex';

export default function PlexScreen() {
  const connected = usePlexConnected();
  const [busy, setBusy] = useState<'login' | 'refresh' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, bump] = useState(0);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function connect() {
    setError(null);
    setBusy('login');
    abort.current = new AbortController();
    try {
      const login = await beginPlexLogin(abort.current.signal);
      if (Platform.OS !== 'web') await Linking.openURL(login.url);
      await login.done;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect to Plex.");
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    setBusy('refresh');
    try {
      await refreshPlexIndex();
    } finally {
      setBusy(null);
      bump((n) => n + 1);
    }
  }

  function disconnect() {
    showMenu('Disconnect Plex?', 'Play on Plex goes grey until you connect again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: disconnectPlex },
    ]);
  }

  const account = connected ? plexAccount() : null;
  const summary = connected ? plexIndexSummary() : null;

  return (
    <Screen>
      <Txt color="textSecondary">
        Connect Plex and movies and shows that are on one of your servers get a Play on Plex button. Your Plex sign in stays on this device.
      </Txt>
      {error ? <Notice text={error} tone="error" /> : null}
      {account ? (
        <>
          <Section title={account.username ?? 'Plex account'}>
            <Group>
              {account.servers.length === 0 ? <Row title="No servers on this account" /> : null}
              {account.servers.map((name) => {
                const s = summary?.servers.find((x) => x.name === name);
                return (
                  <Row
                    key={name}
                    title={name}
                    subtitle={!s ? 'Reading the library…' : s.reachable ? `${s.titles.toLocaleString()} movies and shows` : "Couldn't reach it. Showing what was known."}
                  />
                );
              })}
            </Group>
          </Section>
          {summary ? (
            <Txt variant="footnote" color="textSecondary">
              Library read {formatDate(new Date(summary.at).toISOString().slice(0, 10))}. Only titles Plex has matched to TMDB are found.
            </Txt>
          ) : null}
          <Button title="Refresh library" variant="secondary" onPress={refresh} loading={busy === 'refresh'} />
          <Button title="Disconnect Plex" variant="danger" onPress={disconnect} />
        </>
      ) : (
        <Button title={busy === 'login' ? 'Waiting for Plex…' : 'Connect Plex'} onPress={connect} loading={busy === 'login'} />
      )}
    </Screen>
  );
}
