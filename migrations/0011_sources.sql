-- Multi-source isolated metadata schema (additive, idempotent).
-- Each provider stores its raw/normalized data in dedicated source_* tables
-- so providers can be audited, refreshed, disabled, or purged independently.

CREATE TABLE IF NOT EXISTS source_config (
  provider TEXT PRIMARY KEY,          -- wikidata | tvmaze | tvdb | trakt | tmdb
  enabled INTEGER NOT NULL DEFAULT 1, -- 1 = active, 0 = disabled/quarantined
  priority INTEGER NOT NULL DEFAULT 100,
  license TEXT,
  attribution_url TEXT,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO source_config (provider, enabled, priority, license, attribution_url, updated_at) VALUES
  ('wikidata', 1, 10, 'CC0 1.0', 'https://www.wikidata.org', datetime('now')),
  ('tvmaze',   1, 20, 'CC BY-SA 4.0', 'https://www.tvmaze.com', datetime('now')),
  ('tvdb',     1, 30, 'TheTVDB v4', 'https://thetvdb.com', datetime('now')),
  ('trakt',    1, 40, 'Trakt API Terms', 'https://trakt.tv', datetime('now')),
  ('tmdb',     1, 90, 'TMDB API Terms', 'https://www.themoviedb.org', datetime('now'));

-- Cross-provider identity crosswalk -----------------------------------------

CREATE TABLE IF NOT EXISTS external_ids (
  entity_kind TEXT NOT NULL,          -- work | episode | person
  entity_id TEXT NOT NULL,
  provider TEXT NOT NULL,             -- wikidata | imdb | tvdb | tvmaze | trakt | tmdb
  external_id TEXT NOT NULL,
  matched_by TEXT,
  verified_at TEXT NOT NULL,
  PRIMARY KEY (entity_kind, entity_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_external_ids_lookup ON external_ids (provider, external_id);

-- Per-entity field provenance map (avoid ALTER TABLE idempotency issues) -----

CREATE TABLE IF NOT EXISTS entity_source_map (
  entity_kind TEXT NOT NULL,          -- work | episode | person
  entity_id TEXT NOT NULL,
  source_map_json TEXT NOT NULL,      -- JSON: { field: provider }
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_kind, entity_id)
);

-- Isolated TMDB tables (quarantined / toggleable) ----------------------------

CREATE TABLE IF NOT EXISTS source_tmdb_works (
  tmdb_id INTEGER NOT NULL,
  tmdb_type TEXT NOT NULL,            -- movie | tv
  work_id TEXT,
  matched_by TEXT,
  title_de TEXT,
  title_en TEXT,
  desc_de TEXT,
  desc_en TEXT,
  year INTEGER,
  first_air_year INTEGER,
  runtime_minutes INTEGER,
  age_rating TEXT,
  genres_json TEXT,
  origin_countries_json TEXT,
  backdrop_path TEXT,
  poster_path TEXT,
  still_path TEXT,
  trailers_json TEXT,
  storage_backdrop_path TEXT,
  storage_poster_path TEXT,
  storage_still_path TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (tmdb_type, tmdb_id)
);

CREATE INDEX IF NOT EXISTS idx_source_tmdb_works_work ON source_tmdb_works (work_id);

CREATE TABLE IF NOT EXISTS source_tmdb_episodes (
  tmdb_series_id INTEGER NOT NULL,
  tmdb_season_number INTEGER NOT NULL,
  tmdb_episode_number INTEGER NOT NULL,
  episode_id TEXT,
  title_de TEXT,
  title_en TEXT,
  desc_de TEXT,
  desc_en TEXT,
  air_date TEXT,
  still_path TEXT,
  storage_still_path TEXT,
  trailer_json TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (tmdb_series_id, tmdb_season_number, tmdb_episode_number)
);

CREATE INDEX IF NOT EXISTS idx_source_tmdb_episodes_ep ON source_tmdb_episodes (episode_id);

CREATE TABLE IF NOT EXISTS source_tmdb_credits (
  tmdb_type TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  role TEXT NOT NULL,                 -- cast | crew
  position INTEGER NOT NULL,
  person_id INTEGER,
  name TEXT NOT NULL,
  character TEXT,
  job TEXT,
  department TEXT,
  profile_path TEXT,
  storage_profile_path TEXT,
  PRIMARY KEY (tmdb_type, tmdb_id, role, position)
);

CREATE TABLE IF NOT EXISTS source_tmdb_people (
  person_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  biography_de TEXT,
  biography_en TEXT,
  birthday TEXT,
  deathday TEXT,
  place_of_birth TEXT,
  known_for_department TEXT,
  profile_path TEXT,
  storage_profile_path TEXT,
  imdb_id TEXT,
  homepage TEXT,
  fetched_at TEXT NOT NULL
);

-- Isolated Wikidata tables (CC0 1.0) ---------------------------------------

CREATE TABLE IF NOT EXISTS source_wikidata_works (
  qid TEXT PRIMARY KEY,
  work_id TEXT,
  label_de TEXT,
  label_en TEXT,
  desc_de TEXT,
  desc_en TEXT,
  year INTEGER,
  runtime_minutes INTEGER,
  origin_countries_json TEXT,
  genres_json TEXT,
  imdb_id TEXT,
  tmdb_id TEXT,
  tvdb_id TEXT,
  tvmaze_id TEXT,
  trakt_id TEXT,
  source_url TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_source_wikidata_works_work ON source_wikidata_works (work_id);

CREATE TABLE IF NOT EXISTS source_wikidata_people (
  qid TEXT PRIMARY KEY,
  person_id TEXT,
  name TEXT,
  desc_de TEXT,
  desc_en TEXT,
  birthday TEXT,
  deathday TEXT,
  birth_place TEXT,
  imdb_id TEXT,
  homepage TEXT,
  source_url TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

-- Isolated TVmaze tables (CC BY-SA 4.0) --------------------------------------

CREATE TABLE IF NOT EXISTS source_tvmaze_shows (
  tvmaze_id INTEGER PRIMARY KEY,
  work_id TEXT,
  name TEXT,
  summary_text TEXT,
  premiered TEXT,
  ended TEXT,
  runtime INTEGER,
  status TEXT,
  genres_json TEXT,
  imdb_id TEXT,
  tvdb_id INTEGER,
  image_medium TEXT,
  image_original TEXT,
  storage_poster_path TEXT,
  source_url TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_source_tvmaze_shows_work ON source_tvmaze_shows (work_id);

CREATE TABLE IF NOT EXISTS source_tvmaze_episodes (
  tvmaze_episode_id INTEGER PRIMARY KEY,
  tvmaze_show_id INTEGER NOT NULL,
  episode_id TEXT,
  season INTEGER NOT NULL,
  number INTEGER,
  name TEXT,
  summary_text TEXT,
  airdate TEXT,
  runtime INTEGER,
  image_original TEXT,
  storage_still_path TEXT,
  source_url TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_source_tvmaze_episodes_show ON source_tvmaze_episodes (tvmaze_show_id);

CREATE TABLE IF NOT EXISTS source_tvmaze_cast (
  tvmaze_show_id INTEGER NOT NULL,
  person_tvmaze_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  person_name TEXT NOT NULL,
  character_name TEXT,
  person_image TEXT,
  storage_profile_path TEXT,
  source_url TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (tvmaze_show_id, position)
);

-- Isolated TheTVDB v4 tables -------------------------------------------------

CREATE TABLE IF NOT EXISTS source_tvdb_works (
  tvdb_id INTEGER NOT NULL,
  tvdb_type TEXT NOT NULL,            -- movie | series
  work_id TEXT,
  name_de TEXT,
  name_en TEXT,
  overview_de TEXT,
  overview_en TEXT,
  year INTEGER,
  runtime INTEGER,
  age_rating TEXT,
  genres_json TEXT,
  imdb_id TEXT,
  source_url TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (tvdb_type, tvdb_id)
);

CREATE TABLE IF NOT EXISTS source_tvdb_episodes (
  tvdb_episode_id INTEGER PRIMARY KEY,
  tvdb_series_id INTEGER NOT NULL,
  episode_id TEXT,
  season INTEGER NOT NULL,
  number INTEGER NOT NULL,
  name_de TEXT,
  name_en TEXT,
  overview_de TEXT,
  overview_en TEXT,
  air_date TEXT,
  image_url TEXT,
  storage_still_path TEXT,
  source_url TEXT,
  fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_tvdb_artworks (
  tvdb_artwork_id INTEGER PRIMARY KEY,
  tvdb_type TEXT NOT NULL,
  tvdb_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                 -- poster | backdrop | banner | clearart
  language TEXT,
  image_url TEXT NOT NULL,
  storage_path TEXT,
  score REAL,
  fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_tvdb_trailers (
  tvdb_type TEXT NOT NULL,
  tvdb_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  name TEXT,
  url TEXT NOT NULL,
  provider TEXT,
  key TEXT,
  language TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (tvdb_type, tvdb_id, position)
);

-- Isolated Trakt tables ------------------------------------------------------

CREATE TABLE IF NOT EXISTS source_trakt_works (
  trakt_id INTEGER NOT NULL,
  trakt_type TEXT NOT NULL,           -- movie | show
  slug TEXT,
  work_id TEXT,
  title TEXT,
  overview TEXT,
  year INTEGER,
  runtime INTEGER,
  rating REAL,
  votes INTEGER,
  genres_json TEXT,
  certification TEXT,
  imdb_id TEXT,
  tvdb_id INTEGER,
  tmdb_id INTEGER,
  source_url TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (trakt_type, trakt_id)
);
