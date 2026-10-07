-- Plus alerts share the delivery queue with reminders. A browser's schedule upload only replaces
-- its reminders, so alerts waiting to go out survive it.
ALTER TABLE reminders ADD COLUMN kind TEXT NOT NULL DEFAULT 'reminder';

-- What each show looked like at the last check, to notice new seasons and endings.
CREATE TABLE show_state (
  tmdb_id INTEGER PRIMARY KEY,
  status TEXT,
  seasons INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);
