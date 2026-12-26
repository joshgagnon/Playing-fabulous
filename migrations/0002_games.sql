CREATE TABLE game (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE TABLE game_player (
  game_id TEXT NOT NULL REFERENCES game(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(game_id,user_id)
);
CREATE INDEX game_player_user_idx ON game_player(user_id);
CREATE TABLE leaderboard (
  game_id TEXT NOT NULL REFERENCES game(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('asc','desc')),
  min_score INTEGER NOT NULL,
  max_score INTEGER NOT NULL CHECK(max_score >= min_score),
  min_duration_ms INTEGER NOT NULL DEFAULT 0 CHECK(min_duration_ms >= 0),
  PRIMARY KEY(game_id,id)
);
CREATE TABLE score_session (
  id TEXT PRIMARY KEY NOT NULL,
  game_id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  submitted_at INTEGER,
  score INTEGER,
  FOREIGN KEY(game_id,user_id) REFERENCES game_player(game_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY(game_id,board_id) REFERENCES leaderboard(game_id,id) ON DELETE CASCADE
);
CREATE INDEX score_session_expiry_idx ON score_session(expires_at);
CREATE INDEX score_session_player_idx ON score_session(game_id,user_id);
CREATE INDEX score_session_board_idx ON score_session(game_id,board_id);
CREATE TABLE best_score (
  game_id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  achieved_at INTEGER NOT NULL,
  PRIMARY KEY(game_id,board_id,user_id),
  FOREIGN KEY(game_id,user_id) REFERENCES game_player(game_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY(game_id,board_id) REFERENCES leaderboard(game_id,id) ON DELETE CASCADE
);
CREATE INDEX best_score_desc_idx ON best_score(game_id,board_id,score DESC,achieved_at ASC,user_id ASC);
CREATE INDEX best_score_asc_idx ON best_score(game_id,board_id,score ASC,achieved_at ASC,user_id ASC);
CREATE INDEX best_score_player_idx ON best_score(game_id,user_id);
CREATE TRIGGER apply_best_score AFTER UPDATE OF submitted_at ON score_session
WHEN OLD.submitted_at IS NULL AND NEW.submitted_at IS NOT NULL
BEGIN
  INSERT INTO best_score(game_id,board_id,user_id,score,achieved_at)
  VALUES(NEW.game_id,NEW.board_id,NEW.user_id,NEW.score,NEW.submitted_at)
  ON CONFLICT(game_id,board_id,user_id) DO UPDATE SET score=excluded.score, achieved_at=excluded.achieved_at
  WHERE CASE (SELECT direction FROM leaderboard WHERE game_id=NEW.game_id AND id=NEW.board_id)
    WHEN 'desc' THEN excluded.score > best_score.score
    ELSE excluded.score < best_score.score END;
END;
CREATE TABLE game_save (
  game_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 4),
  data TEXT NOT NULL CHECK(length(CAST(data AS BLOB)) <= 32768),
  version INTEGER NOT NULL CHECK(version >= 1),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(game_id,user_id,slot),
  FOREIGN KEY(game_id,user_id) REFERENCES game_player(game_id,user_id) ON DELETE CASCADE
);
