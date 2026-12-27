-- Registers Substitutely. Safe to run again.
-- Local:  npx wrangler d1 execute DB --local --file=./scripts/substitutely.sql
-- Remote: npx wrangler d1 execute DB --remote --file=./scripts/substitutely.sql
INSERT INTO game(id,name) VALUES('substitutely','Substitutely') ON CONFLICT DO NOTHING;
INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms,cadence)
VALUES('substitutely','daily','Daily poem, fewest guesses','asc',1,1000,0,'daily') ON CONFLICT DO NOTHING;
