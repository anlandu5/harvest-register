-- Bootstrap for a new D1 database. Do not use this as an upgrade migration.
CREATE TABLE IF NOT EXISTS harvests (
  id INTEGER PRIMARY KEY,
  grower TEXT NOT NULL,
  harvest_time TEXT NOT NULL,
  submitted_at TEXT DEFAULT (datetime('now', '+8 hours')),
  request_id TEXT NOT NULL UNIQUE,
  extra TEXT NOT NULL DEFAULT '{}',
  edit_hash TEXT
);

CREATE INDEX IF NOT EXISTS harvest_time_order ON harvests(harvest_time, id);
CREATE UNIQUE INDEX IF NOT EXISTS harvest_edit_key ON harvests(edit_hash);

CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expiry INTEGER
);

