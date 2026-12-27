-- Admin-only metadata. No changes to game API tables or behavior.
CREATE TABLE admin_audit (
  id TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX admin_audit_created_idx ON admin_audit(created_at DESC, id DESC);
CREATE INDEX game_player_created_idx ON game_player(created_at);
CREATE INDEX score_session_created_idx ON score_session(created_at);
