CREATE TABLE games (
  id TEXT PRIMARY KEY,
  home TEXT NOT NULL,
  away TEXT NOT NULL,
  token_hash TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE score_events (
  game_id TEXT NOT NULL REFERENCES games(id),
  event_id TEXT NOT NULL,
  team TEXT NOT NULL CHECK(team IN ('home','away')),
  points INTEGER NOT NULL CHECK(points IN (1,2,3)),
  PRIMARY KEY(game_id, event_id)
);
