/** Checks the CAPTCHA (Cloudflare Turnstile) that every report carries, NFR-SEC-12. */

export interface HumanDeps {
  /** The secret of the Turnstile widget whose site key is in src/components/human-check.web.tsx. */
  TURNSTILE_SECRET: string;
  /** Where the form lives. A token from any other site is refused. */
  TURNSTILE_HOSTNAME: string;
}

/** Cloudflare's public secret for local runs. It accepts any token, and names no site or action. */
const TEST_SECRET = '1x0000000000000000000000000000000AA';
const ACTION = 'feedback';

/** Each token works once and for five minutes; Cloudflare keeps track of that. Throws if it can't answer. */
export async function isHuman(token: unknown, ip: string, env: HumanDeps): Promise<boolean> {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(8_000),
  });
  const result = (await res.json()) as { success?: boolean; hostname?: string; action?: string; 'error-codes'?: string[] };
  // Our own mistake, or Cloudflare's, not the visitor's.
  const broken = result['error-codes']?.find((code) => /secret|internal|bad-request/.test(code));
  if (broken || (!res.ok && !result['error-codes'])) throw new Error(`Turnstile answered ${broken ?? res.status}`);
  if (result.success !== true) return false;
  return env.TURNSTILE_SECRET === TEST_SECRET || (result.hostname === env.TURNSTILE_HOSTNAME && result.action === ACTION);
}
