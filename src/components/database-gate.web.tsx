import { useEffect, useState, type ReactNode } from 'react';

import { DatabaseInUse } from '@/components/database-in-use';

/**
 * On the web the database lives in the browser's private file system (OPFS), and only one page
 * of this site can hold it open; a second one crashes with NoModificationAllowedError. So a page
 * takes a Web Lock before it opens the database, and holds it until it unloads:
 *
 * - Another open tab shows "Use here" instead of crashing. Pressing it asks the tab that has
 *   the library to step aside: that tab reloads without opening the database.
 * - On arrival, a page says hello on a BroadcastChannel. A copy of this site that the browser
 *   froze in its back/forward cache (the page left behind for Google sign-in) is thrown away
 *   when a message reaches it, which frees the database.
 */
const NAME = 'episodic-database';
const PAUSED_KEY = 'episodic.database-paused';
/** How long to wait for the lock before offering "Use here", in case no tab answers. */
const PATIENCE_MS = 1500;

type Phase = 'waiting' | 'blocked' | 'ready' | 'paused';

function readPaused(): boolean {
  try {
    return sessionStorage.getItem(PAUSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writePaused(paused: boolean): void {
  try {
    if (paused) sessionStorage.setItem(PAUSED_KEY, '1');
    else sessionStorage.removeItem(PAUSED_KEY);
  } catch {
    // Without storage the page just opens the database again after a reload.
  }
}

function askOthersToStepAside(): void {
  const channel = new BroadcastChannel(NAME);
  channel.postMessage('take-over');
  channel.close();
}

export function DatabaseGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(() => (readPaused() ? 'paused' : 'waiting'));

  useEffect(() => {
    if (readPaused() || typeof navigator.locks === 'undefined') {
      if (typeof navigator.locks === 'undefined') setTimeout(() => setPhase('ready'));
      return;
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
        writePaused(true);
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
        setPhase('ready');
        return held;
      })
      .catch(() => setPhase('ready'));

    return () => {
      clearTimeout(patience);
      release();
      channel.close();
    };
  }, []);

  function takeOver() {
    askOthersToStepAside();
    if (phase === 'paused') {
      writePaused(false);
      window.location.reload();
    } else {
      setPhase('waiting');
    }
  }

  if (phase === 'ready') return children;
  if (phase === 'waiting') return null;
  return <DatabaseInUse onUseHere={takeOver} />;
}
