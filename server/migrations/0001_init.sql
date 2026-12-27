CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  user_hash TEXT NOT NULL,
  server_id TEXT NOT NULL,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER,
  last_seen_ts INTEGER NOT NULL,
  place_version INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT 'unknown',
  country TEXT NOT NULL DEFAULT '??',
  is_new INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sessions_game_start ON sessions(game_id, start_ts);
CREATE INDEX sessions_game_end ON sessions(game_id, end_ts);
CREATE INDEX sessions_open ON sessions(game_id, server_id, user_hash, end_ts);

CREATE TABLE players (
  game_id TEXT NOT NULL,
  user_hash TEXT NOT NULL,
  first_day TEXT,
  device TEXT NOT NULL DEFAULT 'unknown',
  country TEXT NOT NULL DEFAULT '??',
  PRIMARY KEY (game_id, user_hash)
);
CREATE INDEX players_first_day ON players(game_id, first_day);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  user_hash TEXT NOT NULL,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  robux INTEGER NOT NULL
);
CREATE INDEX purchases_game_ts ON purchases(game_id, ts);

CREATE TABLE heartbeats (
  game_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  players INTEGER NOT NULL,
  place_version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, server_id, ts)
);
CREATE INDEX heartbeats_game_ts ON heartbeats(game_id, ts);

CREATE TABLE versions (
  game_id TEXT NOT NULL,
  place_version INTEGER NOT NULL,
  first_seen_ts INTEGER NOT NULL,
  PRIMARY KEY (game_id, place_version)
);

CREATE TABLE ingest_stats (
  game_id TEXT NOT NULL,
  day TEXT NOT NULL,
  dropped INTEGER NOT NULL DEFAULT 0,
  orphans INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, day)
);

CREATE TABLE daily_metrics (
  game_id TEXT NOT NULL,
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  value REAL,
  PRIMARY KEY (game_id, day, metric)
);

CREATE TABLE roblox_daily (
  game_id TEXT NOT NULL,
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  status TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (game_id, day, metric)
);

CREATE TABLE roblox_benchmarks (
  game_id TEXT NOT NULL,
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  percentile INTEGER NOT NULL,
  value REAL NOT NULL,
  genre TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (game_id, day, metric, percentile)
);
