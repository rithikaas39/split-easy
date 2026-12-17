CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sample_key TEXT UNIQUE
) STRICT;
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL, name_key TEXT NOT NULL, removed_at TEXT,
  UNIQUE (group_id, name_key), UNIQUE (group_id, id)
) STRICT;
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  payer_id INTEGER NOT NULL, description TEXT NOT NULL, date TEXT NOT NULL,
  paise INTEGER NOT NULL CHECK (paise BETWEEN 1 AND 1000000000),
  split TEXT NOT NULL CHECK (split IN ('equal', 'exact', 'percentage')),
  UNIQUE (group_id, id), FOREIGN KEY (group_id, payer_id) REFERENCES members(group_id, id)
) STRICT;
CREATE INDEX IF NOT EXISTS expense_order ON expenses(group_id, date DESC, id DESC);
CREATE TABLE IF NOT EXISTS expense_shares (
  group_id INTEGER NOT NULL, expense_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  paise INTEGER NOT NULL CHECK (paise >= 0), basis INTEGER CHECK (basis BETWEEN 0 AND 10000),
  PRIMARY KEY (expense_id, member_id),
  FOREIGN KEY (group_id, expense_id) REFERENCES expenses(group_id, id) ON DELETE CASCADE,
  FOREIGN KEY (group_id, member_id) REFERENCES members(group_id, id)
) STRICT;
CREATE TABLE IF NOT EXISTS settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL, recipient_id INTEGER NOT NULL, paise INTEGER NOT NULL CHECK (paise > 0),
  recorded_at TEXT NOT NULL, CHECK (sender_id <> recipient_id),
  FOREIGN KEY (group_id, sender_id) REFERENCES members(group_id, id),
  FOREIGN KEY (group_id, recipient_id) REFERENCES members(group_id, id)
) STRICT;
CREATE INDEX IF NOT EXISTS settlement_order ON settlements(group_id, id DESC);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, status INTEGER NOT NULL, response TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS notification_subscriptions (
  member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  address TEXT NOT NULL, generation TEXT NOT NULL, confirm_hash TEXT UNIQUE,
  unsubscribe_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1))
) STRICT;
CREATE TABLE IF NOT EXISTS notification_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  event TEXT NOT NULL, address TEXT NOT NULL, kind TEXT NOT NULL, targets TEXT NOT NULL, token TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, UNIQUE (event, address)
) STRICT;
CREATE INDEX IF NOT EXISTS notification_due ON notification_outbox(next_at, id);
CREATE TABLE IF NOT EXISTS notification_requests (
  member_id INTEGER NOT NULL, address_hash TEXT NOT NULL, requested_at INTEGER NOT NULL
) STRICT;
