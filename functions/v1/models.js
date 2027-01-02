
/**
 * 凉宫数据统一 API 网关
 *
 * GET /v1/models
 *
 * OpenAI-compatible 模型列表接口
 *
 * 功能：
 * 1. Bearer API Key 鉴权
 * 2. RPM 请求限流
 * 3. 仅查询当前用户自己的模型
 * 4. 只返回在线节点上正在运行且启用推理的模型
 * 5. 返回 OpenAI 兼容格式
 */

import { authenticateApiKey } from "../_lib/api-key-auth.js";

const ONLINE_THRESHOLD = 90;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function apiError(message, type, code) {
  return {
    error: {
      message,
      type,
      code,
    },
  };
}

export async function onRequestGet({ request, env }) {
  try {
    // 1. 检查数据库
    if (!env.DB) {
      return json(
        apiError(
          "数据库服务暂时不可用",
          "server_error",
          "database_unavailable"
        ),
        503
      );
    }

    // 2. API Key 鉴权及 RPM 限流
    const auth = await authenticateApiKey(request, env);

    if (auth.error) {
      const headers = {};

      if (auth.retryAfter) {
        headers["Retry-After"] = String(auth.retryAfter);
      }

      return json(
        apiError(
          auth.error,
          auth.status === 429
            ? "rate_limit_error"
            : "authentication_error",
          auth.status === 429
            ? "rate_limit_exceeded"
            : "invalid_api_key"
        ),
        auth.status,
        headers
      );
    }

    const userId = auth.user.id;

    // 3. 查询当前用户可调用的模型
    const now = Math.floor(Date.now() / 1000);

    const result = await env.DB.prepare(`
      SELECT
        m.id,
        m.model_id,
        m.model_name,
        m.runtime,
        m.model_version,
        m.status,
        m.created_at,
        m.adapter_type,
        m.upstream_model_name,
        m.inference_enabled,

        n.id AS node_id,
        n.name AS node_name,
        n.last_seen_at

      FROM node_model_instances m

      INNER JOIN ai_nodes n
        ON n.id = m.node_id

      WHERE
        m.owner_id = ?
        AND n.owner_id = ?

        AND n.deleted_at IS NULL

        AND m.status = 'running'

        AND m.inference_enabled = 1

        AND m.adapter_type != 'unconfigured'

        AND m.endpoint_url IS NOT NULL
        AND m.endpoint_url != ''

        AND m.upstream_model_name IS NOT NULL
        AND m.upstream_model_name != ''

        AND n.last_seen_at IS NOT NULL
        AND n.last_seen_at >= ?

      ORDER BY m.created_at DESC
    `)
      .bind(
        userId,
        userId,
        now - ONLINE_THRESHOLD
      )
      .all();

    const models = (result.results || []).map(model => ({
      id: model.model_id,
      object: "model",
      created: Number(model.created_at || 0),
      owned_by: "lianggong-data",

      // 扩展信息
      name: model.model_name,
      runtime: model.runtime,
      version: model.model_version || "",
      node: model.node_name,
    }));

    // 4. OpenAI 兼容响应
    return json({
      object: "list",
      data: models,
    });

  } catch (error) {
    console.error(
      "[Gateway] GET /v1/models error:",
      error
    );

    return json(
      apiError(
        "模型列表服务内部错误",
        "server_error",
        "internal_error"
      ),
      500
    );
  }
}
