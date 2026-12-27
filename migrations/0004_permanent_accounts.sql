CREATE TABLE device_code (
  id TEXT PRIMARY KEY NOT NULL,
  device_code TEXT NOT NULL UNIQUE,
  user_code TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES "user"(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')),
  last_polled_at INTEGER,
  polling_interval INTEGER,
  client_id TEXT,
  scope TEXT
);
CREATE INDEX device_code_expiry_idx ON device_code(expires_at);
CREATE INDEX device_code_user_idx ON device_code(user_id);
CREATE INDEX verification_expiry_idx ON verification(expires_at);
CREATE INDEX score_session_user_idx ON score_session(user_id);
CREATE TABLE guest_account_link (
  guest_user_id TEXT PRIMARY KEY NOT NULL,
  permanent_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  linked_at INTEGER NOT NULL
);
CREATE INDEX guest_link_permanent_idx ON guest_account_link(permanent_user_id);
-- All-or-nothing ownership transfer. Reject overlapping memberships rather than
-- choosing which cloud save, name or leaderboard entry to overwrite.
CREATE TRIGGER transfer_guest_account AFTER INSERT ON guest_account_link
BEGIN
  SELECT CASE WHEN NEW.guest_user_id=NEW.permanent_user_id OR
    NOT EXISTS(SELECT 1 FROM "user" WHERE id=NEW.guest_user_id AND is_anonymous=1) OR
    NOT EXISTS(SELECT 1 FROM "user" WHERE id=NEW.permanent_user_id AND COALESCE(is_anonymous,0)=0 AND email_verified=1)
    THEN RAISE(ABORT,'invalid_guest_link') END;
  SELECT CASE WHEN EXISTS(
    SELECT 1 FROM game_player guest JOIN game_player permanent ON permanent.game_id=guest.game_id
    WHERE guest.user_id=NEW.guest_user_id AND permanent.user_id=NEW.permanent_user_id
  ) THEN RAISE(ABORT,'overlapping_membership') END;
  -- Public IDs are UUIDs, so this reserved temporary prefix cannot clash.
  UPDATE game_player SET public_id='link:'||public_id WHERE user_id=NEW.guest_user_id;
  INSERT INTO game_player(game_id,user_id,public_id,display_name,created_at)
    SELECT game_id,NEW.permanent_user_id,substr(public_id,6),display_name,created_at
    FROM game_player WHERE user_id=NEW.guest_user_id;
  UPDATE score_session SET user_id=NEW.permanent_user_id WHERE user_id=NEW.guest_user_id;
  UPDATE best_score SET user_id=NEW.permanent_user_id WHERE user_id=NEW.guest_user_id;
  UPDATE game_save SET user_id=NEW.permanent_user_id WHERE user_id=NEW.guest_user_id;
  DELETE FROM "user" WHERE id=NEW.guest_user_id;
END;
