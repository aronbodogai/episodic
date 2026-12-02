import { decodePendingConsent, describeScopes, encodePendingConsent, PENDING_CONSENT_MS, validAuthorizationId } from '../consent';

describe('validAuthorizationId', () => {
  it('accepts ids and rejects anything that could change a URL', () => {
    expect(validAuthorizationId('8a1b2c3d-4e5f-6789-abcd-ef0123456789')).toBe(true);
    expect(validAuthorizationId('')).toBe(false);
    expect(validAuthorizationId('a&next=https://evil.example')).toBe(false);
    expect(validAuthorizationId(['a'])).toBe(false);
  });
});

describe('describeScopes', () => {
  it('words the standard scopes, keeps unknown ones and drops repeats', () => {
    expect(describeScopes('openid email  email custom:read')).toEqual(['Know that it is you', 'Your email address', 'custom:read']);
    expect(describeScopes('')).toEqual([]);
    expect(describeScopes(undefined)).toEqual([]);
  });
});

describe('pending consent', () => {
  const now = 1_800_000_000_000;

  it('comes back within the time limit', () => {
    const raw = encodePendingConsent('abc-123', now);
    expect(decodePendingConsent(raw, now + PENDING_CONSENT_MS - 1)).toBe('abc-123');
  });

  it('is dropped when too old, from the future, or broken', () => {
    expect(decodePendingConsent(encodePendingConsent('abc', now), now + PENDING_CONSENT_MS)).toBeNull();
    expect(decodePendingConsent(encodePendingConsent('abc', now), now - 1)).toBeNull();
    expect(decodePendingConsent('{', now)).toBeNull();
    expect(decodePendingConsent(JSON.stringify({ id: 'a/b', at: now }), now)).toBeNull();
    expect(decodePendingConsent(null, now)).toBeNull();
  });
});
