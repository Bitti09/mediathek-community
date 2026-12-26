-- Reverse-lookup indexes for navigation/filtering by actor, crew member,
-- channel, theme, stream audio language, subtitles, and quality.
-- SQLite maintains these automatically on every INSERT/UPDATE/DELETE (save).
-- Idempotent: safe to re-run with `pnpm db:migrate`.

CREATE INDEX IF NOT EXISTS idx_credits_person ON credits (person_id, role, work_id);
CREATE INDEX IF NOT EXISTS idx_links_channel ON links (channel, avail_state);
CREATE INDEX IF NOT EXISTS idx_links_quality ON links (quality, avail_state);
CREATE INDEX IF NOT EXISTS idx_work_themes_theme ON work_themes (theme, work_id);
CREATE INDEX IF NOT EXISTS idx_link_audio_lang ON link_audio (language, kind, link_id);
CREATE INDEX IF NOT EXISTS idx_link_subtitles_lang ON link_subtitles (language, link_id);
