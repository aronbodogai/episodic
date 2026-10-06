-- Web reminders waiting to be delivered. Each payload is encrypted by the browser for itself,
-- so the server can't read it. Rows go once delivered, or 12 hours after they were due.

CREATE TABLE subscriptions (
  -- SHA-256 of the endpoint, hex.
  id TEXT PRIMARY KEY,
  -- The browser's push address at its push service (Google, Mozilla, Apple or Microsoft).
  endpoint TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE reminders (
  subscription TEXT NOT NULL,
  -- When to deliver it, in milliseconds since 1970.
  at INTEGER NOT NULL,
  -- aes128gcm message, base64url.
  payload TEXT NOT NULL,
  PRIMARY KEY (subscription, at)
);

CREATE INDEX reminders_by_time ON reminders (at);
