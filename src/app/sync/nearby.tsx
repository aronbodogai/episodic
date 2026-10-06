import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { formatDay, plural } from '@/components/format';
import { goBack } from '@/components/nav';
import { Button, Group, Notice, Row, Screen, Section, Txt } from '@/components/ui';
import { Fonts, Spacing } from '@/constants/theme';
import { buildBackup, parseBackup, serializeBackup } from '@/core/backup';
import { toDateString } from '@/core/dates';
import { mergeLibraries, type ChangeCounts, type MergeResult } from '@/core/merge';
import {
  ChunkAssembler,
  chunkMessages,
  decodeMessage,
  encodeMessage,
  pairingCode,
  PROTOCOL,
  PROTOCOL_VERSION,
  type NearbyMessage,
} from '@/core/nearby-protocol';
import { loadLibrary, writeLibrary } from '@/data/library';
import { appVersion } from '@/services/diagnostics';
import { loadNearbyModule, loadPeerSyncs, nearbyPermissionsGranted, recordPeerSync } from '@/services/nearby';
import { useAppState } from '@/state/app-state';

type Phase = 'unavailable' | 'starting' | 'searching' | 'invited' | 'connecting' | 'confirm' | 'waiting' | 'syncing' | 'done' | 'error';

interface Peer {
  peerId: string;
  name: string;
}

/** Apple and Google each have their own nearby technology, so iPhones and Android phones can't sync with each other this way. */
const SAME_PLATFORM =
  Platform.OS === 'android'
    ? 'Works between Android devices with the app open on both. Nothing goes through a server. For an iPhone or iPad, use a backup file.'
    : 'Works between iPhone and iPad with the app open on both. Nothing goes through a server. For an Android device, use a backup file.';

function deviceName(): string {
  return Device.deviceName ?? Device.modelName ?? 'Episodic device';
}

function describe(c: ChangeCounts, episodes: ChangeCounts): string {
  const parts = [
    episodes.added ? `+${plural(episodes.added, 'episode')}` : null,
    episodes.removed ? `−${plural(episodes.removed, 'episode')}` : null,
    c.added ? `+${plural(c.added, 'title')}` : null,
    c.updated + c.removed ? `${plural(c.updated + c.removed, 'title')} updated` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing new';
}

export default function NearbyScreen() {
  const db = useSQLiteContext();
  const { settings, libraryChanged } = useAppState();
  const [phase, setPhase] = useState<Phase>(() => (loadNearbyModule() ? 'starting' : 'unavailable'));
  const [peers, setPeers] = useState<Peer[]>([]);
  const [invite, setInvite] = useState<Peer | null>(null);
  const [peer, setPeer] = useState<Peer | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [result, setResult] = useState<MergeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = toDateString(new Date());

  // Protocol state that must not trigger renders.
  const session = useRef({
    nonce: Crypto.randomUUID(),
    peerId: null as string | null,
    peerName: '',
    localConfirmed: false,
    peerConfirmed: false,
    sent: false,
    merged: false,
    peerDone: false,
    finished: false,
    assembler: new ChunkAssembler(),
  });

  function fail(message: string) {
    setError(message);
    setPhase('error');
  }

  async function send(m: NearbyMessage) {
    const mod = loadNearbyModule();
    const s = session.current;
    if (!mod || !s.peerId) return;
    await mod.sendText(s.peerId, encodeMessage(m));
  }

  function maybeFinish() {
    const s = session.current;
    if (!s.merged || !s.peerDone || s.finished) return;
    s.finished = true;
    recordPeerSync(s.peerName);
    setPhase('done');
    setTimeout(() => loadNearbyModule()?.disconnect().catch(() => {}), 1000);
  }

  async function startTransfer() {
    const s = session.current;
    if (s.sent) return;
    s.sent = true;
    setPhase('syncing');
    try {
      const library = await loadLibrary(db);
      const text = serializeBackup(
        buildBackup(library, { exportedAt: new Date().toISOString(), region: settings.region, app: appVersion() }),
        false,
      );
      for (const chunk of chunkMessages(s.nonce, text)) await send(chunk);
    } catch {
      fail("Couldn't send your library. Keep both devices close and try again.");
    }
  }

  async function receiveLibrary(text: string) {
    const s = session.current;
    try {
      const { backup } = parseBackup(text);
      const merged = mergeLibraries(await loadLibrary(db), { titles: backup.titles, episodes: backup.episodes });
      await writeLibrary(db, merged.library);
      libraryChanged();
      setResult(merged);
      s.merged = true;
      await send({ t: 'done' });
      maybeFinish();
    } catch {
      await send({ t: 'error', message: "The other device couldn't read the library." }).catch(() => {});
      fail("Couldn't read the other device's library. Update both apps and try again.");
    }
  }

  const onMessage = useEffectEvent((text: string) => {
    const m = decodeMessage(text);
    const s = session.current;
    if (!m) return;
    switch (m.t) {
      case 'hello':
        if (m.v !== PROTOCOL_VERSION) {
          fail('The other device runs a different version of Episodic. Update both apps.');
          return;
        }
        s.peerName = m.name;
        setPeer((p) => (p ? { ...p, name: m.name } : p));
        setCode(pairingCode(s.nonce, m.nonce));
        setPhase('confirm');
        return;
      case 'confirm':
        s.peerConfirmed = true;
        if (s.localConfirmed) startTransfer();
        return;
      case 'chunk': {
        const full = s.assembler.add(m);
        if (full !== null) receiveLibrary(full);
        return;
      }
      case 'done':
        s.peerDone = true;
        maybeFinish();
        return;
      case 'error':
        fail(m.message);
    }
  });

  const onConnected = useEffectEvent((p: Peer) => {
    const s = session.current;
    s.peerId = p.peerId;
    s.peerName = p.name;
    setPeer(p);
    setPhase('connecting');
    send({ t: 'hello', p: PROTOCOL, v: PROTOCOL_VERSION, nonce: s.nonce, name: deviceName() }).catch(() =>
      fail("Couldn't reach the other device."),
    );
  });

  const onDisconnected = useEffectEvent(() => {
    if (!session.current.finished) fail('The other device disconnected. Keep both screens on and try again.');
  });

  useEffect(() => {
    const mod = loadNearbyModule();
    if (!mod) return;
    const name = deviceName();
    const unsubscribes = [
      mod.onPeerFound((p) => setPeers((list) => (list.some((x) => x.peerId === p.peerId) ? list : [...list, p]))),
      mod.onPeerLost((p) => setPeers((list) => list.filter((x) => x.peerId !== p.peerId))),
      mod.onInvitationReceived((p) => {
        setInvite(p);
        setPhase('invited');
      }),
      mod.onConnected((p) => onConnected(p)),
      mod.onDisconnected(() => onDisconnected()),
      mod.onTextReceived(({ text }) => onMessage(text)),
    ];
    nearbyPermissionsGranted()
      .then((granted) => {
        if (!granted) throw new Error('Nearby permissions denied');
        return Promise.all([mod.startAdvertise(name), mod.startDiscovery(name)]);
      })
      .then(
        () => setPhase((p) => (p === 'starting' ? 'searching' : p)),
        () =>
          fail(
            Platform.OS === 'android'
              ? "Nearby sync couldn't start. Allow Nearby devices and Location for Episodic in Android Settings, and turn on Bluetooth."
              : "Nearby sync couldn't start. Check that Bluetooth and Local Network access are allowed.",
          ),
      );
    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      mod.stopAdvertise().catch(() => {});
      mod.stopDiscovery().catch(() => {});
      mod.disconnect().catch(() => {});
    };
  }, []);

  async function connect(p: Peer) {
    setPeer(p);
    setPhase('connecting');
    try {
      await loadNearbyModule()?.requestConnection(p.peerId);
    } catch {
      fail(`Couldn't connect to ${p.name}.`);
    }
  }

  async function accept() {
    if (!invite) return;
    setPhase('connecting');
    try {
      await loadNearbyModule()?.acceptConnection(invite.peerId);
    } catch {
      fail(`Couldn't connect to ${invite.name}.`);
    }
  }

  async function decline() {
    if (invite) await loadNearbyModule()?.rejectConnection(invite.peerId).catch(() => {});
    setInvite(null);
    setPhase('searching');
  }

  async function confirmCode() {
    const s = session.current;
    s.localConfirmed = true;
    await send({ t: 'confirm' }).catch(() => {});
    if (s.peerConfirmed) startTransfer();
    else setPhase('waiting');
  }

  async function rejectCode() {
    await send({ t: 'error', message: "The codes didn't match, so nothing was synced." }).catch(() => {});
    await loadNearbyModule()?.disconnect().catch(() => {});
    fail("The codes didn't match, so nothing was synced.");
  }

  const history = loadPeerSyncs();

  return (
    <Screen>
      {phase === 'unavailable' ? (
        <Notice text="Nearby sync works in the Episodic app for iPhone, iPad and Android. It isn't available in Expo Go or on the web." />
      ) : null}

      {phase === 'starting' || phase === 'searching' ? (
        <>
          <Txt color="textSecondary">Open Nearby sync on your other device and keep both screens on.</Txt>
          <Section title="Devices nearby">
            {peers.length === 0 ? (
              <View style={styles.waiting}>
                <ActivityIndicator />
                <Txt color="textSecondary">Looking for devices…</Txt>
              </View>
            ) : (
              <Group>
                {peers.map((p) => (
                  <Row key={p.peerId} title={p.name} right={<Button small variant="secondary" title="Connect" onPress={() => connect(p)} />} />
                ))}
              </Group>
            )}
          </Section>
        </>
      ) : null}

      {phase === 'invited' && invite ? (
        <View style={styles.card}>
          <Txt variant="headline">{invite.name} wants to sync</Txt>
          <Txt color="textSecondary">{"You'll both check a code before anything is shared."}</Txt>
          <View style={styles.buttons}>
            <Button title="Decline" variant="secondary" onPress={decline} style={{ flex: 1 }} />
            <Button title="Accept" onPress={accept} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}

      {phase === 'connecting' ? (
        <View style={styles.waiting}>
          <ActivityIndicator />
          <Txt color="textSecondary">Connecting{peer ? ` to ${peer.name}` : ''}…</Txt>
        </View>
      ) : null}

      {phase === 'confirm' && code ? (
        <View style={styles.card}>
          <Txt color="textSecondary" style={{ textAlign: 'center' }}>
            Check that both screens show
          </Txt>
          <Txt variant="largeTitle" style={styles.code}>
            {code}
          </Txt>
          <View style={styles.buttons}>
            <Button title="They don't match" variant="secondary" onPress={rejectCode} style={{ flex: 1 }} />
            <Button title="Codes match" onPress={confirmCode} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}

      {phase === 'waiting' || phase === 'syncing' ? (
        <View style={styles.waiting}>
          <ActivityIndicator />
          <Txt color="textSecondary">{phase === 'waiting' ? `Waiting for ${peer?.name ?? 'the other device'} to confirm…` : 'Syncing…'}</Txt>
        </View>
      ) : null}

      {phase === 'done' && result ? (
        <>
          <Notice text={`Synced with ${peer?.name ?? 'the other device'}.`} />
          <Group>
            <Row title="Received" value={describe(result.received.titles, result.received.episodes)} />
            <Row title="Sent" value={describe(result.sent.titles, result.sent.episodes)} />
            <Row title="Conflicts resolved" value={String(result.conflicts)} />
          </Group>
          <Button title="Done" onPress={() => goBack('/sync')} />
        </>
      ) : null}

      {phase === 'error' ? (
        <>
          <Notice text={error ?? 'Something went wrong.'} tone="error" />
          <Button title="Try again" onPress={() => router.replace('/sync/nearby')} />
        </>
      ) : null}

      {history.length > 0 ? (
        <Section title="Last synced" footer={SAME_PLATFORM}>
          <Group>
            {history.map((h) => (
              <Row key={h.name} title={h.name} value={formatDay(toDateString(new Date(h.at)), today)} />
            ))}
          </Group>
        </Section>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  waiting: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three },
  card: { gap: Spacing.three, paddingVertical: Spacing.three },
  buttons: { flexDirection: 'row', gap: Spacing.two },
  code: { textAlign: 'center', fontSize: 44, lineHeight: 52, letterSpacing: 12, fontFamily: Fonts?.mono },
});
