
-- 凉宫数据：模型实例推理连接配置
-- 一个节点可以运行多个模型，每个模型独立配置推理接口。

ALTER TABLE node_model_instances
ADD COLUMN adapter_type TEXT NOT NULL DEFAULT 'unconfigured';

ALTER TABLE node_model_instances
ADD COLUMN endpoint_url TEXT;

ALTER TABLE node_model_instances
ADD COLUMN api_path TEXT NOT NULL DEFAULT '/v1/chat/completions';

ALTER TABLE node_model_instances
ADD COLUMN upstream_model_name TEXT;

ALTER TABLE node_model_instances
ADD COLUMN auth_type TEXT NOT NULL DEFAULT 'none';

ALTER TABLE node_model_instances
ADD COLUMN auth_header_name TEXT NOT NULL DEFAULT 'Authorization';

ALTER TABLE node_model_instances
ADD COLUMN auth_secret_ciphertext TEXT;

ALTER TABLE node_model_instances
ADD COLUMN request_timeout_ms INTEGER NOT NULL DEFAULT 60000;

ALTER TABLE node_model_instances
ADD COLUMN inference_enabled INTEGER NOT NULL DEFAULT 0;

ALTER TABLE node_model_instances
ADD COLUMN inference_config_updated_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_node_model_inference
ON node_model_instances(inference_enabled, status);
