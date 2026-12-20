-- B2B API schema (database atlas-b2b). See b2b/docs/DESIGN.md.

CREATE TABLE partner (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  contact_email    TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  trade_margin_pct REAL NOT NULL DEFAULT 0.08,
  allowed_regions  TEXT NOT NULL DEFAULT '[]',   -- JSON array of region ids; empty = all
  allowed_origins  TEXT NOT NULL DEFAULT '[]',   -- JSON array of browser origins; empty = server only
  rate_per_minute  INTEGER NOT NULL DEFAULT 60,
  quota_per_day    INTEGER NOT NULL DEFAULT 2000,
  created_at       TEXT NOT NULL
);

-- Only a SHA-256 of the whole key is kept; the key itself is shown once, when issued.
CREATE TABLE api_key (
  id          TEXT PRIMARY KEY,
  partner_id  TEXT NOT NULL REFERENCES partner(id),
  key_hash    TEXT NOT NULL UNIQUE,
  scopes      TEXT NOT NULL,                     -- JSON array
  live        INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  revoked_at  TEXT
);

-- Fixed-window counters: one row per key per minute, and per key per day for quotes.
CREATE TABLE usage_minute (key_id TEXT NOT NULL, minute INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (key_id, minute));
CREATE TABLE usage_day (key_id TEXT NOT NULL, day TEXT NOT NULL, quotes INTEGER NOT NULL, PRIMARY KEY (key_id, day));

CREATE TABLE quote (
  id           TEXT PRIMARY KEY,
  partner_id   TEXT NOT NULL REFERENCES partner(id),
  reference    TEXT,
  created_at   TEXT NOT NULL,
  valid_until  TEXT NOT NULL,
  request      TEXT NOT NULL,                    -- JSON
  response     TEXT NOT NULL                     -- JSON
);
CREATE INDEX quote_partner ON quote (partner_id, created_at);

CREATE TABLE booking_request (
  id          TEXT PRIMARY KEY,
  partner_id  TEXT NOT NULL REFERENCES partner(id),
  quote_id    TEXT NOT NULL REFERENCES quote(id),
  status      TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_review', 'confirmed', 'declined')),
  lead_name   TEXT NOT NULL,
  lead_email  TEXT NOT NULL,
  note        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX booking_partner ON booking_request (partner_id, created_at);

CREATE TABLE idempotency (
  partner_id  TEXT NOT NULL,
  key         TEXT NOT NULL,
  status      INTEGER NOT NULL,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (partner_id, key)
);
