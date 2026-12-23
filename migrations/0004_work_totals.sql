-- Total aired seasons/episodes reported by TMDB for TV series.
-- Allows displaying "4 of 8 episodes available" (available count always from our DB).

ALTER TABLE works ADD COLUMN total_seasons INTEGER;
ALTER TABLE works ADD COLUMN total_episodes INTEGER;
