-- People metadata from TMDB (/person/{id}), prepared for future person pages.
-- Applied idempotently by `pnpm db:migrate`.

CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,             -- TMDB person id
  name TEXT NOT NULL,
  biography_de TEXT,
  biography_en TEXT,
  birthday TEXT,
  deathday TEXT,
  place_of_birth TEXT,
  known_for_department TEXT,
  profile_path TEXT,
  imdb_id TEXT,
  homepage TEXT,
  tmdb_fetched_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_people_name ON people (name);
