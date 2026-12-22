-- Catalog source of truth (replaces the YAML files as the serving source).
-- Normalized: one table per entity with real foreign keys; repeated groups
-- (themes, tags, credits, audio, subtitles, regions, topics, items, rows)
-- live in child tables. 1:1 embeds (TMDB ref, images, trailer, availability)
-- are columns on the entity table. Applied idempotently by
-- scripts/catalog-import.mjs, which mirrors the YAML into these tables.

-- The single-blob draft (one catalog_entries table) never shipped.
DROP TABLE IF EXISTS catalog_entries;

-- Movies and series ----------------------------------------------------------

CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,                -- movie:amy | series:tatort
  kind TEXT NOT NULL,                 -- movie | series
  title_de TEXT,
  title_en TEXT,
  description_de TEXT,
  description_en TEXT,
  year INTEGER,
  first_air_year INTEGER,
  runtime_minutes INTEGER,
  highlight INTEGER,
  added_at TEXT NOT NULL,
  -- TMDB reference (1:1)
  tmdb_type TEXT,                     -- movie | tv
  tmdb_id INTEGER,
  tmdb_matched_by TEXT,
  tmdb_fetched_at TEXT,
  -- Images (1:1, TMDB paths)
  backdrop_path TEXT,
  poster_path TEXT,
  still_path TEXT,
  -- Trailer (1:1)
  trailer_provider TEXT,
  trailer_key TEXT,
  trailer_language TEXT,
  trailer_official INTEGER,           -- boolean
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_works_kind ON works (kind);

CREATE TABLE IF NOT EXISTS work_themes (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  theme TEXT NOT NULL,                -- documentary | music | culture
  position INTEGER NOT NULL,
  PRIMARY KEY (work_id, position)
);

CREATE TABLE IF NOT EXISTS work_tags (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (work_id, position)
);

CREATE TABLE IF NOT EXISTS work_origin_countries (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  country TEXT NOT NULL,              -- ISO 3166-1 alpha-2
  position INTEGER NOT NULL,
  PRIMARY KEY (work_id, position)
);

-- Series IDs per broadcaster, e.g. ARD's own series id for a co-production.
CREATE TABLE IF NOT EXISTS work_broadcaster_series (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  broadcaster TEXT NOT NULL,
  series_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (work_id, position)
);

-- Cast and crew from TMDB, keyed by TMDB person id where known.
CREATE TABLE IF NOT EXISTS credits (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                 -- cast | crew
  position INTEGER NOT NULL,
  person_id INTEGER,                  -- TMDB person id
  name TEXT NOT NULL,
  character TEXT,                     -- cast only
  job TEXT,                           -- crew only
  department TEXT,                    -- crew only
  profile_path TEXT,
  PRIMARY KEY (work_id, role, position)
);

-- Episodes -------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS episodes (
  id TEXT PRIMARY KEY,                -- episode:tatort-s01e02
  series_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  title_de TEXT,
  title_en TEXT,
  description_de TEXT,
  description_en TEXT,
  air_date TEXT,
  added_at TEXT,
  -- TMDB episode reference (1:1)
  tmdb_series_id INTEGER,
  tmdb_season_number INTEGER,
  tmdb_episode_number INTEGER,
  tmdb_fetched_at TEXT,
  -- Images (1:1)
  backdrop_path TEXT,
  poster_path TEXT,
  still_path TEXT,
  -- Trailer (1:1)
  trailer_provider TEXT,
  trailer_key TEXT,
  trailer_language TEXT,
  trailer_official INTEGER,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_episodes_series ON episodes (series_id);

-- Broadcaster links (the only place a broadcaster appears) -------------------

CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,                -- link:ard:demo-buena-vista
  broadcaster TEXT NOT NULL,
  channel TEXT NOT NULL,
  source_id TEXT NOT NULL,
  official_url TEXT NOT NULL,
  -- Target: exactly one of the two FK columns. kind is derived (work -> movie).
  target_work_id TEXT REFERENCES works(id),
  target_episode_id TEXT REFERENCES episodes(id),
  first_seen_at TEXT,
  -- Availability (1:1)
  avail_ends_at TEXT,
  avail_declared_end TEXT,
  avail_timezone TEXT,
  avail_region_mode TEXT,             -- only | except | all | unknown
  avail_reachable INTEGER,            -- boolean
  avail_state TEXT,                   -- active | ended | unverified
  avail_observed_at TEXT,
  -- Technical (1:1, groups in child tables below)
  quality TEXT,                       -- sd | hd | fullHd | uhd
  updated_at TEXT NOT NULL,
  CHECK ((target_work_id IS NULL) <> (target_episode_id IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_links_target_work ON links (target_work_id);
CREATE INDEX IF NOT EXISTS idx_links_target_episode ON links (target_episode_id);

CREATE TABLE IF NOT EXISTS link_regions (
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  code TEXT NOT NULL,                 -- ISO 3166-1 alpha-2
  position INTEGER NOT NULL,
  PRIMARY KEY (link_id, position)
);

CREATE TABLE IF NOT EXISTS link_audio (
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  language TEXT NOT NULL,             -- BCP 47
  kind TEXT NOT NULL,                 -- original | dubbed | voice-over | audio-description
  source_tag TEXT,                    -- raw broadcaster tag, e.g. Rai 'VO'
  PRIMARY KEY (link_id, position)
);

CREATE TABLE IF NOT EXISTS link_subtitles (
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  language TEXT NOT NULL,             -- BCP 47
  position INTEGER NOT NULL,
  PRIMARY KEY (link_id, position)
);

-- Collections (manual ordering is the position column) ----------------------

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,                -- picks
  title_de TEXT,
  title_en TEXT,
  description_de TEXT,
  description_en TEXT,
  active_from TEXT,
  active_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  target_work_id TEXT REFERENCES works(id),
  target_episode_id TEXT REFERENCES episodes(id),
  note_de TEXT,
  note_en TEXT,
  PRIMARY KEY (collection_id, position),
  CHECK ((target_work_id IS NULL) <> (target_episode_id IS NULL))
);

-- Page row configuration -----------------------------------------------------

CREATE TABLE IF NOT EXISTS pages (
  key TEXT PRIMARY KEY,               -- home | movies | series | music | documentary | culture
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS page_rows (
  page_key TEXT NOT NULL REFERENCES pages(key) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  row_key TEXT NOT NULL,              -- section key
  PRIMARY KEY (page_key, position)
);

-- Live entries ---------------------------------------------------------------

CREATE TABLE IF NOT EXISTS live_entries (
  id TEXT PRIMARY KEY,
  broadcaster TEXT NOT NULL,
  channel TEXT NOT NULL,
  language TEXT,                      -- BCP 47
  origin_country TEXT,
  official_url TEXT NOT NULL,
  -- Availability (1:1)
  avail_ends_at TEXT,
  avail_declared_end TEXT,
  avail_timezone TEXT,
  avail_region_mode TEXT,
  avail_reachable INTEGER,
  avail_state TEXT,
  avail_observed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS live_topics (
  live_id TEXT NOT NULL REFERENCES live_entries(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (live_id, position)
);

CREATE TABLE IF NOT EXISTS live_regions (
  live_id TEXT NOT NULL REFERENCES live_entries(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (live_id, position)
);

-- Catalog-level metadata and the change trail that replaces Git history ------

CREATE TABLE IF NOT EXISTS catalog_meta (
  key TEXT NOT NULL PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  path TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_catalog_audit_ts ON catalog_audit (ts);
