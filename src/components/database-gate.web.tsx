import { useEffect, useState, type ReactNode } from 'react';

import { DatabaseInUse, PrivateTab, storageAvailable } from '@/components/database-in-use';
import { startTemporaryLibrary } from '@/data/temporary-library.web';

/**
 * On the web the database lives in the browser's private file system (OPFS), and only one page
 * of this site can hold it open; a second one crashes with NoModificationAllowedError. So a page
 * takes a Web Lock before it opens the database, and holds it until it unloads:
 *
 * - Another open tab shows "Use here" instead of crashing. Pressing it asks the tab that has
 *   the library to step aside: that tab reloads without opening the database.
 * - A browser that won't give the page a file system at all (Safari's Private Browsing) gets a
 *   library in memory instead, after a screen that says it won't last.
 * - On arrival, a page says hello on a BroadcastChannel. A copy of this site that the browser
 *   froze in its back/forward cache (the page left behind for Google sign-in) is thrown away
 *   when a message reaches it, which frees the database.
 */
const NAME = 'episodic-database';
const PAUSED_KEY = 'episodic.database-paused';
const PRIVATE_SEEN_KEY = 'episodic.private-tab-seen';
/** How long to wait for the lock before offering "Use here", in case no tab answers. */
const PATIENCE_MS = 1500;

type Phase = 'waiting' | 'blocked' | 'ready' | 'paused' | 'private';

function readFlag(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    if (on) sessionStorage.setItem(key, '1');
    else sessionStorage.removeItem(key);
  } catch {
    // Without storage the page just starts from the beginning after a reload.
  }
}

function askOthersToStepAside(): void {
  const channel = new BroadcastChannel(NAME);
  channel.postMessage('take-over');
  channel.close();
}

export function DatabaseGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(() => (readFlag(PAUSED_KEY) ? 'paused' : 'waiting'));

  useEffect(() => {
    let cancelled = false;
    const storage = storageAvailable();
    // Opening the database file without storage crashes, so "ready" waits for the check.
    const ready = () =>
      storage.then((ok) => {
        if (cancelled) return;
        if (!ok) startTemporaryLibrary();
        setPhase(ok || readFlag(PRIVATE_SEEN_KEY) ? 'ready' : 'private');
      });
    if (readFlag(PAUSED_KEY) || typeof navigator.locks === 'undefined') {
      if (typeof navigator.locks === 'undefined') ready();
      return () => {
        cancelled = true;
      };
    }
    const channel = new BroadcastChannel(NAME);
    let holding = false;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    channel.onmessage = (event: MessageEvent) => {
      if (event.data === 'hello' && holding) channel.postMessage('in-use');
      else if (event.data === 'in-use' && !holding) setPhase('blocked');
      else if (event.data === 'take-over' && holding) {
        // Reloading without the database releases it to the tab that asked.
        writeFlag(PAUSED_KEY, true);
        window.location.reload();
      }
    };
    channel.postMessage('hello');

    const patience = setTimeout(() => {
      if (!holding) setPhase('blocked');
    }, PATIENCE_MS);

    navigator.locks
      .request(NAME, () => {
        holding = true;
        clearTimeout(patience);
        ready();
        return held;
      })
      .catch(() => ready());

    return () => {
      cancelled = true;
      clearTimeout(patience);
      release();
      channel.close();
    };
  }, []);

  function takeOver() {
    askOthersToStepAside();
    if (phase === 'paused') {
      writeFlag(PAUSED_KEY, false);
      window.location.reload();
    } else {
      setPhase('waiting');
    }
  }

  if (phase === 'private') {
    return (
      <PrivateTab
        onContinue={() => {
          writeFlag(PRIVATE_SEEN_KEY, true);
          setPhase('ready');
        }}
      />
    );
  }
  if (phase === 'ready') return children;
  if (phase === 'waiting') return null;
  return <DatabaseInUse onUseHere={takeOver} />;
}
