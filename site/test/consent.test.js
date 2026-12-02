import assert from 'node:assert/strict';
import { test } from 'node:test';

import { consentUrl } from '../src/static/js/consent.js';

test('hands an authorization request to the web app', () => {
  assert.equal(
    consentUrl('?authorization_id=8a1b2c3d-4e5f-6789-abcd-ef0123456789'),
    'https://app.episodic.aroncreates.com/oauth/consent?authorization_id=8a1b2c3d-4e5f-6789-abcd-ef0123456789',
  );
});

test('ignores addresses without a usable request', () => {
  assert.equal(consentUrl(''), null);
  assert.equal(consentUrl('?authorization_id='), null);
  assert.equal(consentUrl('?authorization_id=x%26next%3Dhttps://evil.example'), null);
});
