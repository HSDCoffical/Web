
-- =====================================================
-- 凉宫数据开发者服务基础数据表
-- API 管理 / API 密钥 / API 调用统计
-- 时间字段统一使用 Unix 秒
-- =====================================================

-- 用户 API 密钥
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_last4 TEXT NOT NULL,

  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled', 'revoked')),

  permissions_json TEXT NOT NULL DEFAULT '[]',

  rpm_limit INTEGER NOT NULL DEFAULT 60,
  daily_token_limit INTEGER NOT NULL DEFAULT 0,

  expires_at INTEGER,
  last_used_at INTEGER,

  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user
ON api_keys(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_api_keys_status
ON api_keys(user_id, status);


-- API 请求记录
CREATE TABLE IF NOT EXISTS api_request_logs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,

  user_id TEXT NOT NULL,
  api_key_id TEXT,

  endpoint TEXT NOT NULL,
  model_id TEXT NOT NULL DEFAULT '',

  provider TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL DEFAULT 0,

  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,

  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT NOT NULL DEFAULT '',

  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_logs_user_time
ON api_request_logs(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_api_logs_key_time
ON api_request_logs(api_key_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_api_logs_request
ON api_request_logs(request_id);


-- API 每日用量统计
CREATE TABLE IF NOT EXISTS api_usage_daily (
  user_id TEXT NOT NULL,
  stat_date TEXT NOT NULL,

  request_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,

  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,

  total_latency_ms INTEGER NOT NULL DEFAULT 0,

  updated_at INTEGER NOT NULL,

  PRIMARY KEY (user_id, stat_date)
);

CREATE INDEX IF NOT EXISTS idx_api_usage_date
ON api_usage_daily(stat_date);
