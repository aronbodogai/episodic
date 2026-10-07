/** Input checks, redirect parsing and error messages for the sign-in screens. */

export const MIN_PASSWORD_LENGTH = 8;

export function emailProblem(email: string): string | null {
  const value = email.trim();
  if (!value) return 'Enter your email address.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "That doesn't look like an email address.";
  return null;
}

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  return null;
}

/** Email codes are 6 digits by default; Supabase lets a project use up to 10. */
export function codeProblem(code: string): string | null {
  if (!/^\d{6,10}$/.test(code.trim())) return 'Enter the code from the email.';
  return null;
}

function readParams(part: string, into: Map<string, string>): void {
  for (const pair of part.split('&')) {
    if (!pair) continue;
    const [rawKey, ...rest] = pair.split('=');
    const decode = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    into.set(decode(rawKey), decode(rest.join('=')));
  }
}

export type AuthRedirect = { code: string } | { error: string };

/**
 * Reads where a sign-in redirect landed: `?code=` from Google or an email link (PKCE), or an
 * error that Supabase or the provider added. Null when the URL has neither.
 *
 * A code only works on the device that started the sign-in. Session tokens in a link are never
 * used: anyone can put their own in a link, and signing in with them would sync this device's
 * library into their account.
 */
export function readAuthRedirect(url: string): AuthRedirect | null {
  const params = new Map<string, string>();
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const queryAt = beforeHash.indexOf('?');
  if (queryAt >= 0) readParams(beforeHash.slice(queryAt + 1), params);
  if (hashAt >= 0) readParams(url.slice(hashAt + 1), params);

  // access_denied means the person said no on the provider's consent screen.
  if (params.get('error') === 'access_denied') return { error: 'Sign-in was cancelled.' };
  const error = params.get('error_description') || params.get('error');
  if (error) return { error };
  const code = params.get('code');
  if (code) return { code };
  // Email links sent without PKCE carry tokens. Following one still confirms the address.
  if (params.has('access_token')) {
    return { error: "This link can't sign you in. If it confirmed your email address, sign in with your email and password." };
  }
  return null;
}

/** The parts of a Supabase AuthError, or a WebAuthnError from a passkey prompt, the messages depend on. */
export interface AuthErrorLike {
  code?: string;
  status?: number;
  name?: string;
  message?: string;
}

/**
 * Whether the person closed the passkey prompt or let it time out. Browsers report both as
 * NotAllowedError; starting another prompt aborts the one before.
 */
export function passkeyCancelled(error: AuthErrorLike): boolean {
  return error.name === 'NotAllowedError' || error.code === 'ERROR_CEREMONY_ABORTED';
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'Wrong email or password.',
  email_not_confirmed: 'Confirm your email address first.',
  user_already_exists: 'An account with this email already exists. Sign in instead.',
  email_exists: 'An account with this email already exists. Sign in instead.',
  weak_password: 'That password is too easy to guess. Try a longer one.',
  same_password: 'That is already your password. Choose a new one.',
  otp_expired: 'That code is wrong or has expired. Check the latest email, or send a new code.',
  over_email_send_rate_limit: 'Too many emails were sent. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many attempts. Wait a few minutes and try again.',
  signup_disabled: "New accounts can't be created right now.",
  email_provider_disabled: "Email sign-in isn't available right now.",
  provider_disabled: "This sign-in method isn't available right now.",
  email_address_invalid: "That email address can't be used. Try another one.",
  bad_code_verifier: 'Sign-in was interrupted. Try again.',
  flow_state_expired: 'Sign-in took too long. Try again.',
  flow_state_not_found: 'Sign-in was interrupted. Try again.',
  session_not_found: 'Your session ended. Sign in again.',
  refresh_token_not_found: 'Your session ended. Sign in again.',
  passkey_disabled: "Passkeys aren't available right now.",
  too_many_passkeys: 'Your account has as many passkeys as it can hold. Remove one first.',
  webauthn_challenge_expired: 'That took too long. Try again.',
  webauthn_challenge_not_found: 'That took too long. Try again.',
  webauthn_credential_exists: 'That passkey is already on your account.',
  webauthn_credential_not_found:
    "That passkey isn't on your account any more. Sign in another way, and delete it from your password manager.",
  webauthn_verification_failed: "The passkey couldn't be checked. Try again.",
  // From the browser's passkey prompt rather than Supabase.
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: 'Your password manager already has a passkey for this account.',
  ERROR_INVALID_DOMAIN: "Passkeys don't work at this address.",
  ERROR_INVALID_RP_ID: "Passkeys don't work at this address.",
};

export function authErrorMessage(error: AuthErrorLike | null | undefined): string {
  if (!error) return 'Something went wrong. Try again.';
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
  if (error.name === 'AuthRetryableFetchError' || error.status === 0) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  return error.message || 'Something went wrong. Try again.';
}
