-- Catalog source of truth (replaces the YAML files as the serving source).
-- Each row holds one entry in exactly the shape its YAML file had, so the
-- runtime loader is a JSON parse and behavior stays identical.
-- Applied idempotently by scripts/catalog-import.mjs.

CREATE TABLE IF NOT EXISTS catalog_entries (
  path TEXT NOT NULL PRIMARY KEY,     -- file identity, e.g. movies/barbara.yaml
  kind TEXT NOT NULL,                 -- movie | series | episode | link | collection | page | live
  broadcaster TEXT NOT NULL DEFAULT '',
  id TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,                 -- the entry as JSON (same shape as the YAML mapping)
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_catalog_entries_kind ON catalog_entries (kind);
CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_entries_kind_id ON catalog_entries (kind, id);
CREATE INDEX IF NOT EXISTS idx_catalog_entries_target ON catalog_entries (target_id);

-- Small key/value store for catalog-level metadata (e.g. last import source).
CREATE TABLE IF NOT EXISTS catalog_meta (
  key TEXT NOT NULL PRIMARY KEY,
  value TEXT NOT NULL
);

-- Replaces the Git history as the change trail: every write notes who did it.
CREATE TABLE IF NOT EXISTS catalog_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  path TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_catalog_audit_ts ON catalog_audit (ts);