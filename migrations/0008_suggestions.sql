-- Suggestions from the public "Titel vorschlagen" form (pure DB intake).
-- Only the typed form fields are stored: no IP address, no user agent, no
-- account, no cookie. `contact` is voluntary, used only for follow-up
-- questions and cleared (NULL) when the suggestion is reviewed.
-- `title_norm` / `url_norm` are the canonical duplicate-check keys.

CREATE TABLE IF NOT EXISTS suggestions (
  id TEXT PRIMARY KEY,                 -- sug_<random>
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | duplicate
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT '',
  official_url TEXT NOT NULL DEFAULT '',
  url_norm TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  contact TEXT,                        -- voluntary, NULL after review
  lang TEXT NOT NULL DEFAULT 'de',     -- de | en
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,            -- CAS token
  reviewed_at TEXT,
  reviewed_by TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  result_kind TEXT,                    -- work | link | duplicate
  result_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_suggestions_status_submitted ON suggestions (status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_suggestions_url_norm ON suggestions (url_norm);
CREATE INDEX IF NOT EXISTS idx_suggestions_title_norm ON suggestions (title_norm);
