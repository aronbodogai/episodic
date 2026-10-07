import { authErrorMessage, codeProblem, emailProblem, passkeyCancelled, passwordProblem, readAuthRedirect } from '../auth';

describe('emailProblem', () => {
  it('accepts an address with surrounding spaces', () => {
    expect(emailProblem('  ada@example.com ')).toBeNull();
  });

  it('rejects empty and malformed input', () => {
    expect(emailProblem('')).toBe('Enter your email address.');
    expect(emailProblem('ada@example')).not.toBeNull();
    expect(emailProblem('ada example.com')).not.toBeNull();
  });
});

describe('passwordProblem', () => {
  it('needs at least 8 characters', () => {
    expect(passwordProblem('1234567')).not.toBeNull();
    expect(passwordProblem('12345678')).toBeNull();
  });
});

describe('codeProblem', () => {
  it('accepts 6 to 10 digits', () => {
    expect(codeProblem('123456')).toBeNull();
    expect(codeProblem(' 1234567890 ')).toBeNull();
    expect(codeProblem('12345')).not.toBeNull();
    expect(codeProblem('12345a')).not.toBeNull();
  });
});

describe('readAuthRedirect', () => {
  it('reads the code from the query string', () => {
    expect(readAuthRedirect('episodic://auth/callback?code=abc-123')).toEqual({ code: 'abc-123' });
    expect(readAuthRedirect('exp://192.168.1.5:8081/--/auth/callback?sb_flow_id=x&code=xyz')).toEqual({ code: 'xyz' });
  });

  it('prefers the error description, from the query or the fragment', () => {
    expect(
      readAuthRedirect('http://localhost:8081/auth/callback?error=server_error&error_description=Unable+to+exchange+external+code'),
    ).toEqual({ error: 'Unable to exchange external code' });
    expect(readAuthRedirect('episodic://auth/callback#error=server_error&error_description=Unable%20to%20exchange')).toEqual({
      error: 'Unable to exchange',
    });
    expect(readAuthRedirect('episodic://auth/callback?error=invalid_request')).toEqual({ error: 'invalid_request' });
  });

  it('says plainly when the person cancelled on the consent screen', () => {
    expect(readAuthRedirect('episodic://auth/callback?error=access_denied&error_description=The+user+denied')).toEqual({
      error: 'Sign-in was cancelled.',
    });
  });

  it('never signs in with tokens from a link, which anyone can make', () => {
    for (const url of [
      'http://localhost:8081/auth/callback#access_token=a.b.c&expires_in=3600&refresh_token=r1&token_type=bearer&type=signup',
      'episodic://auth/callback#access_token=x&refresh_token=y&type=recovery',
      'https://app.episodic.aroncreates.com/auth/callback?access_token=x&refresh_token=y',
    ]) {
      expect(readAuthRedirect(url)).toEqual({ error: expect.stringMatching(/can't sign you in/) });
    }
  });

  it('returns null when there is nothing to read', () => {
    expect(readAuthRedirect('episodic://auth/callback')).toBeNull();
    expect(readAuthRedirect('episodic://auth/callback?from=settings')).toBeNull();
  });
});

describe('passkeyCancelled', () => {
  it('treats a closed or timed-out prompt as cancelled, not as an error', () => {
    expect(passkeyCancelled({ name: 'NotAllowedError', code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY' })).toBe(true);
    expect(passkeyCancelled({ name: 'AbortError', code: 'ERROR_CEREMONY_ABORTED' })).toBe(true);
    expect(passkeyCancelled({ code: 'webauthn_verification_failed', status: 400 })).toBe(false);
  });
});

describe('authErrorMessage', () => {
  it('maps known Supabase codes', () => {
    expect(authErrorMessage({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('Wrong email or password.');
    expect(authErrorMessage({ code: 'otp_expired' })).toMatch(/send a new code/);
  });

  it('explains passkey failures from Supabase and from the browser prompt', () => {
    expect(authErrorMessage({ code: 'webauthn_challenge_expired' })).toBe('That took too long. Try again.');
    // Used for both adding and signing in, so it can't assume either.
    expect(authErrorMessage({ code: 'webauthn_verification_failed', status: 400 })).toBe("The passkey couldn't be checked. Try again.");
    expect(authErrorMessage({ code: 'webauthn_credential_not_found' })).toMatch(/isn't on your account/);
    expect(authErrorMessage({ name: 'InvalidStateError', code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' })).toMatch(
      /already has a passkey/,
    );
    expect(authErrorMessage({ name: 'SecurityError', code: 'ERROR_INVALID_RP_ID' })).toBe("Passkeys don't work at this address.");
  });

  it('explains network failures', () => {
    expect(authErrorMessage({ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' })).toMatch(/connection/);
  });

  it('falls back to the server message', () => {
    expect(authErrorMessage({ code: 'unexpected_failure', message: 'Database error saving new user' })).toBe(
      'Database error saving new user',
    );
    expect(authErrorMessage(null)).toBe('Something went wrong. Try again.');
  });
});
