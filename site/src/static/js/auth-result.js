/**
 * Supabase adds the outcome of an email link or a sign-in to the address, in the query string
 * (PKCE) or the fragment (tokens). Picks the message /auth/callback shows. Error descriptions
 * aren't shown, so a crafted link can't put its own text on the page.
 *
 * @param {string} search location.search
 * @param {string} hash location.hash
 * @returns {'done' | 'recovery' | 'expired' | 'cancelled' | 'failed' | 'none'}
 */
export function authResult(search, hash) {
  const params = new URLSearchParams(search);
  for (const [key, value] of new URLSearchParams(hash.replace(/^#/, ''))) params.set(key, value);

  const error = params.get('error');
  const code = params.get('error_code');
  if (error || code) {
    if (code === 'otp_expired') return 'expired';
    if (error === 'access_denied') return 'cancelled';
    return 'failed';
  }
  if (params.get('type') === 'recovery') return 'recovery';
  if (params.has('code') || params.has('access_token')) return 'done';
  return 'none';
}
