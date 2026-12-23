-- Multiple selected trailers per work (first entry mirrors works.trailer_*).

CREATE TABLE IF NOT EXISTS work_trailers (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  provider TEXT NOT NULL DEFAULT 'youtube',
  key TEXT NOT NULL,
  name TEXT,
  type TEXT,
  language TEXT,
  official INTEGER,
  PRIMARY KEY (work_id, position)
);
