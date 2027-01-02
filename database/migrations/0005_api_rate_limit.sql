
-- 凉宫数据 API Key RPM 限流记录
-- 使用固定 60 秒窗口

CREATE TABLE IF NOT EXISTS api_rate_limits (
  api_key_id TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,

  PRIMARY KEY (api_key_id, window_start)
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_updated
ON api_rate_limits(updated_at);
