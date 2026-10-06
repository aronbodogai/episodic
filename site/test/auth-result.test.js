import assert from 'node:assert/strict';
import { test } from 'node:test';

import { authResult } from '../src/static/js/auth-result.js';

test('an email link that returns a PKCE code', () => {
  assert.equal(authResult('?code=0b5f2c', ''), 'done');
});

test('a confirmation link that returns tokens in the fragment', () => {
  assert.equal(authResult('', '#access_token=a&expires_in=3600&refresh_token=b&token_type=bearer&type=signup'), 'done');
});

test('a password reset link that returns tokens', () => {
  assert.equal(authResult('', '#access_token=a&refresh_token=b&type=recovery'), 'recovery');
});

test('an expired or reused link, in the query or the fragment', () => {
  const error = 'error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
  assert.equal(authResult(`?${error}`, ''), 'expired');
  assert.equal(authResult('', `#${error}`), 'expired');
});

test('a cancelled Google sign-in', () => {
  assert.equal(authResult('?error=access_denied&error_description=The+user+denied+access', ''), 'cancelled');
});

test('any other error', () => {
  assert.equal(authResult('?error=server_error&error_code=unexpected_failure', ''), 'failed');
  assert.equal(authResult('?error_code=bad_oauth_state', ''), 'failed');
});

test('an error wins over a code', () => {
  assert.equal(authResult('?code=0b5f2c&error=server_error', ''), 'failed');
});

test('a visit without a sign-in result', () => {
  assert.equal(authResult('', ''), 'none');
  assert.equal(authResult('?utm_source=mail', '#top'), 'none');
});
