
-- 用户模型下载记录
CREATE TABLE IF NOT EXISTS user_model_downloads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  model_owner TEXT NOT NULL DEFAULT '',
  model_repo TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  download_url TEXT NOT NULL,
  downloaded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_model_downloads_user_time
ON user_model_downloads(user_id, downloaded_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_model_downloads_model
ON user_model_downloads(user_id, model_id);

-- 用户收藏模型
CREATE TABLE IF NOT EXISTS user_model_favorites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  model_owner TEXT NOT NULL DEFAULT '',
  model_repo TEXT NOT NULL DEFAULT '',
  model_url TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, model_id)
);

CREATE INDEX IF NOT EXISTS idx_user_model_favorites_user_time
ON user_model_favorites(user_id, created_at DESC);
