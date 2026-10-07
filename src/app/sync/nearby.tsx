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
  fitsExchange,
  pairingCode,
  PROTOCOL,
  PROTOCOL_VERSION,
  type NearbyMessage,
} from '@/core/nearby-protocol';
import { loadLibrary, writeLibrary } from '@/data/library';
import { appVersion } from '@/services/diagnostics';
import { commitTo, loadNearbyModule, loadPeerSyncs, nearbyPermissionsGranted, recordPeerSync } from '@/services/nearby';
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
    /** SHA-256 of the nonce, worked out before anyone can connect. */
    commit: '',
    /** The device the person chose with Connect or Accept. Messages from any other are ignored. */
    peerId: null as string | null,
    peerName: '',
    helloSent: false,
    peerCommit: null as string | null,
    peerNonce: null as string | null,
    localConfirmed: false,
    peerConfirmed: false,
    sent: false,
    merged: false,
    peerDone: false,
    finished: false,
    /** Set by the first failure. Nothing more is taken in after it. */
    closed: false,
    outbox: Promise.resolve(),
    assembler: new ChunkAssembler(),
  });

  function fail(message: string) {
    const s = session.current;
    if (s.closed) return;
    s.closed = true;
    setError(message);
    setPhase('error');
  }

  /** Sends in order: each message waits until the one before it has gone. */
  function send(m: NearbyMessage): Promise<void> {
    const s = session.current;
    const sending = s.outbox.then(() => {
      const mod = loadNearbyModule();
      if (mod && s.peerId) return mod.sendText(s.peerId, encodeMessage(m));
    });
    s.outbox = sending.catch(() => {});
    return sending;
  }

  /** Stops over a step that went wrong, and tells the other device why. */
  function abort(message: string) {
    fail(message);
    send({ t: 'error', message })
      .catch(() => {})
      .finally(() => loadNearbyModule()?.disconnect().catch(() => {}));
  }

  /** `hello` goes first, once, with the commitment to this side's nonce. */
  function sayHello() {
    const s = session.current;
    if (s.helloSent) return;
    s.helloSent = true;
    send({ t: 'hello', p: PROTOCOL, v: PROTOCOL_VERSION, commit: s.commit, name: deviceName() }).catch(() =>
      fail("Couldn't reach the other device."),
    );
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

  const onMessage = useEffectEvent((from: string, text: string) => {
    const s = session.current;
    if (from !== s.peerId || s.closed || s.finished) return;
    const m = decodeMessage(text);
    if (!m) return;
    if (!fitsExchange(s, m)) {
      abort('The other device sent something out of order. Update both apps and try again.');
      return;
    }
    switch (m.t) {
      case 'hello':
        if (m.v !== PROTOCOL_VERSION) {
          abort('The other device runs a different version of Episodic. Update both apps.');
          return;
        }
        s.peerCommit = m.commit;
        s.peerName = m.name;
        setPeer((p) => (p ? { ...p, name: m.name } : p));
        // The nonce goes out only now that the other side has committed to its own.
        sayHello();
        send({ t: 'reveal', nonce: s.nonce }).catch(() => fail("Couldn't reach the other device."));
        return;
      case 'reveal': {
        s.peerNonce = m.nonce;
        const expected = s.peerCommit;
        commitTo(m.nonce).then(
          (digest) => {
            if (s.closed) return;
            if (digest !== expected) {
              abort('The other device failed the pairing check, so nothing was synced.');
              return;
            }
            setCode(pairingCode(s.nonce, m.nonce));
            setPhase('confirm');
          },
          () => abort("Couldn't check the other device. Try again."),
        );
        return;
      }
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
    if (p.peerId !== s.peerId) return;
    s.peerName = p.name;
    setPeer(p);
    sayHello();
  });

  const onDisconnected = useEffectEvent((peerId: string) => {
    const s = session.current;
    if (peerId === s.peerId && !s.finished) fail('The other device disconnected. Keep both screens on and try again.');
  });

  const onInvitation = useEffectEvent((p: Peer) => {
    const chosen = session.current.peerId;
    // One device at a time: anyone else asking mid-sync is turned away.
    if (chosen && chosen !== p.peerId) {
      loadNearbyModule()?.rejectConnection(p.peerId).catch(() => {});
      return;
    }
    setInvite(p);
    setPhase('invited');
  });

  useEffect(() => {
    const mod = loadNearbyModule();
    if (!mod) return;
    const name = deviceName();
    const s = session.current;
    const unsubscribes = [
      mod.onPeerFound((p) => setPeers((list) => (list.some((x) => x.peerId === p.peerId) ? list : [...list, p]))),
      mod.onPeerLost((p) => setPeers((list) => list.filter((x) => x.peerId !== p.peerId))),
      mod.onInvitationReceived((p) => onInvitation(p)),
      mod.onConnected((p) => onConnected(p)),
      mod.onDisconnected(({ peerId }) => onDisconnected(peerId)),
      mod.onTextReceived(({ peerId, text }) => onMessage(peerId, text)),
    ];
    nearbyPermissionsGranted()
      .then(async (granted) => {
        if (!granted) throw new Error('Nearby permissions denied');
        s.commit = await commitTo(s.nonce);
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
    session.current.peerId = p.peerId;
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
    session.current.peerId = invite.peerId;
    setPeer(invite);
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

  function rejectCode() {
    abort("The codes didn't match, so nothing was synced.");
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
