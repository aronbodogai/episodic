import { useEffect, useRef } from 'react';

import { API_URL } from '@/services/config';

import type { HumanCheckProps } from './human-check';

/** The public key of the CAPTCHA (Cloudflare Turnstile). Its secret is only in the feedback Worker. */
const SITE_KEY = '0x4AAAAAAHAQQouMilhF7ED3';
/** Cloudflare's key for local runs, which always passes. The Worker then needs the matching test secret. */
const TEST_KEY = '1x00000000000000000000AA';
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(API_URL);
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render(host: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}

let loading: Promise<Turnstile> | null = null;

/** Loaded when the form opens, so the rest of the app never contacts Turnstile. */
function load(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      loading = null;
      reject(new Error('Turnstile did not load'));
    };
    script.src = SCRIPT;
    script.onload = () => {
      const api = (window as { turnstile?: Turnstile }).turnstile;
      if (api) resolve(api);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/** A token works once: change `key` to get a new one after an attempt. */
export function HumanCheck({ onToken, onError }: HumanCheckProps) {
  const host = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onToken, onError });
  useEffect(() => {
    callbacks.current = { onToken, onError };
  });
  useEffect(() => {
    let live = true;
    let remove = () => {};
    load()
      .then((api) => {
        if (!live || !host.current) return;
        const id = api.render(host.current, {
          sitekey: LOCAL ? TEST_KEY : SITE_KEY,
          action: 'feedback',
          size: 'flexible',
          callback: (token: string) => callbacks.current.onToken(token),
          'expired-callback': () => callbacks.current.onToken(null),
          'error-callback': () => {
            callbacks.current.onError();
            return true;
          },
        });
        remove = () => api.remove(id);
      })
      .catch(() => live && callbacks.current.onError());
    return () => {
      live = false;
      remove();
    };
  }, []);
  return <div ref={host} style={{ minHeight: 65 }} />;
}
