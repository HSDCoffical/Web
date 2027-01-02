-- 凉宫数据 API Token 额度预留表

CREATE TABLE IF NOT EXISTS api_token_reservations (
  id TEXT PRIMARY KEY,
  api_key_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  stat_date TEXT NOT NULL,

  reserved_tokens INTEGER NOT NULL DEFAULT 0,
  actual_tokens INTEGER NOT NULL DEFAULT 0,

  status TEXT NOT NULL DEFAULT 'reserved',

  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  settled_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_api_token_reservations_key_date
ON api_token_reservations(api_key_id, stat_date);

CREATE INDEX IF NOT EXISTS idx_api_token_reservations_status
ON api_token_reservations(status);