-- German FSK/USK age rating (from TMDB release_dates / content_ratings, DE).
-- Stored as the bare rating code, e.g. "0", "6", "12", "16", "18".

ALTER TABLE works ADD COLUMN age_rating TEXT;
