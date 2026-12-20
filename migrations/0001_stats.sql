-- Anonymous, cookie-less daily aggregate statistics for Mediathek.community.
-- Schema-enforced zero PII: no IP addresses, hashes, user agents, cookies, or visitor IDs.
-- Dimensions are intentionally separated into distinct rollup tables to prevent re-identification.

CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'de',
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, target_type, target_id, channel, lang)
);

CREATE TABLE IF NOT EXISTS daily_referrers (
  day TEXT NOT NULL,
  host TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, host)
);

CREATE TABLE IF NOT EXISTS daily_countries (
  day TEXT NOT NULL,
  country TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, country)
);

CREATE TABLE IF NOT EXISTS daily_devices (
  day TEXT NOT NULL,
  device TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, device)
);

CREATE TABLE IF NOT EXISTS sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_synced_day TEXT,
  last_synced_at TEXT,
  synced_rows INTEGER NOT NULL DEFAULT 0
);
