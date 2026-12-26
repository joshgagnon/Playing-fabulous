INSERT INTO game(id,name) VALUES('demo','Demo game'),('demo-two','Second demo game') ON CONFLICT DO NOTHING;
INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms)
VALUES ('demo','high-score','High score','desc',0,1000000,0),
       ('demo','speedrun','Fastest time (ms)','asc',1,3600000,0),
       ('demo-two','high-score','High score','desc',0,1000000,0)
ON CONFLICT DO NOTHING;
