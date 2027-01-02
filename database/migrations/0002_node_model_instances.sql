-- 节点模型实例表
-- 不修改原有 ai_nodes 表

CREATE TABLE IF NOT EXISTS node_model_instances (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  node_id TEXT NOT NULL,

  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,

  runtime TEXT NOT NULL DEFAULT 'other',
  model_version TEXT NOT NULL DEFAULT '',

  status TEXT NOT NULL DEFAULT 'unreported'
    CHECK (
      status IN (
        'unreported',
        'running',
        'stopped',
        'error'
      )
    ),

  last_reported_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,

  UNIQUE(node_id, model_id)
);

CREATE INDEX IF NOT EXISTS idx_node_models_owner
ON node_model_instances(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_node_models_node
ON node_model_instances(node_id);

CREATE INDEX IF NOT EXISTS idx_node_models_status
ON node_model_instances(owner_id, status);