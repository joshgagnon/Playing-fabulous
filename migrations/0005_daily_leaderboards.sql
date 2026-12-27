-- A board with cadence 'daily' is a template. The API creates one dated board per day from it,
-- such as daily-2026-12-27, the first time a player opens that date.
ALTER TABLE leaderboard ADD COLUMN cadence TEXT NOT NULL DEFAULT 'none' CHECK(cadence IN ('none','daily'));
-- Set only on dated boards: the template they came from.
ALTER TABLE leaderboard ADD COLUMN parent_id TEXT;
