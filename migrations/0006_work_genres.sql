-- Work genres array (populated from TMDB or edited manually in Admin).

CREATE TABLE IF NOT EXISTS work_genres (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  genre TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (work_id, position)
);

CREATE INDEX IF NOT EXISTS idx_work_genres_genre ON work_genres (genre);
