/**
 * Connecting an AI agent or other app to an account (Supabase Auth's OAuth 2.1 server).
 * The app's MCP server only reads, and the database refuses every write from a connected app's
 * token (public.check_request), so the consent screen can promise read-only access.
 */

/** Authorization requests stop working after a while, so a sign-in in between shouldn't take ages. */
export const PENDING_CONSENT_MS = 10 * 60 * 1000;

const ID = /^[\w-]{1,200}$/;

export function validAuthorizationId(id: unknown): id is string {
  return typeof id === 'string' && ID.test(id);
}

/** What a requested OAuth scope lets the app see, in words. Unknown scopes are listed by name. */
export function describeScopes(scope: string | null | undefined): string[] {
  const known: Record<string, string> = {
    openid: 'Know that it is you',
    email: 'Your email address',
    profile: 'Your name and profile picture, if your account has them',
  };
  const lines = (scope ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => known[s] ?? s);
  return [...new Set(lines)];
}

/** Saved while someone signs in from the consent screen, so the screen can come back afterwards. */
export function encodePendingConsent(id: string, now = Date.now()): string {
  return JSON.stringify({ id, at: now });
}

/** The pending request, if there is one and it isn't too old to use. */
export function decodePendingConsent(raw: string | null, now = Date.now()): string | null {
  if (!raw) return null;
  try {
    const { id, at } = JSON.parse(raw) as { id?: unknown; at?: unknown };
    if (!validAuthorizationId(id) || typeof at !== 'number') return null;
    return now - at >= 0 && now - at < PENDING_CONSENT_MS ? id : null;
  } catch {
    return null;
  }
}
