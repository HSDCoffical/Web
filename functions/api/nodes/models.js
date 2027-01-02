// functions/api/nodes/models.js

import { getAuthenticatedUser } from "../../_lib/auth.js";

const json = (data, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

const ALLOWED_RUNTIMES = [
  "ollama",
  "vllm",
  "lm-studio",
  "llamacpp",
  "transformers",
  "other",
];

// GET：获取当前用户的模型实例
export async function onRequestGet({ request, env }) {
  try {
    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({
        success: false,
        message: auth.error,
      }, auth.status);
    }

    const result = await env.DB.prepare(`
      SELECT
        m.id,
        m.node_id,
        m.model_id,
        m.model_name,
        m.runtime,
        m.model_version,
        m.status,
        m.last_reported_at,
        m.created_at,
        m.updated_at,
        n.name AS node_name,
        n.platform AS node_platform,
        n.last_seen_at AS node_last_seen_at
      FROM node_model_instances m
      INNER JOIN ai_nodes n
        ON n.id = m.node_id
      WHERE
        m.owner_id = ?
        AND n.owner_id = ?
        AND n.deleted_at IS NULL
      ORDER BY m.created_at DESC
    `)
      .bind(auth.user.id, auth.user.id)
      .all();

    return json({
      success: true,
      message: "模型实例列表获取成功",
      data: {
        models: result.results || [],
        total: (result.results || []).length,
      },
    });

  } catch (error) {
    return json({
      success: false,
      message: "获取模型实例失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}

// POST：向现有节点登记一个模型
export async function onRequestPost({ request, env }) {
  try {
    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({
        success: false,
        message: auth.error,
      }, auth.status);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        success: false,
        message: "请求数据格式错误",
      }, 400);
    }

    const nodeId = typeof body.nodeId === "string"
      ? body.nodeId.trim()
      : "";

    const modelId = typeof body.modelId === "string"
      ? body.modelId.trim()
      : "";

    const modelName = typeof body.modelName === "string"
      ? body.modelName.trim()
      : "";

    const runtime = typeof body.runtime === "string"
      ? body.runtime.trim().toLowerCase()
      : "other";

    const modelVersion = typeof body.modelVersion === "string"
      ? body.modelVersion.trim()
      : "";

    if (!nodeId || nodeId.length > 100) {
      return json({
        success: false,
        message: "请选择有效的部署节点",
      }, 400);
    }

    if (!modelId || modelId.length > 160) {
      return json({
        success: false,
        message: "模型 ID 不能为空，且不能超过 160 个字符",
      }, 400);
    }

    if (!modelName || modelName.length > 120) {
      return json({
        success: false,
        message: "模型名称不能为空，且不能超过 120 个字符",
      }, 400);
    }

    if (!ALLOWED_RUNTIMES.includes(runtime)) {
      return json({
        success: false,
        message: "不支持的模型运行环境",
      }, 400);
    }

    if (modelVersion.length > 80) {
      return json({
        success: false,
        message: "模型版本不能超过 80 个字符",
      }, 400);
    }

    // 验证节点确实属于当前用户
    const node = await env.DB.prepare(`
      SELECT id
      FROM ai_nodes
      WHERE
        id = ?
        AND owner_id = ?
        AND deleted_at IS NULL
      LIMIT 1
    `)
      .bind(nodeId, auth.user.id)
      .first();

    if (!node) {
      return json({
        success: false,
        message: "节点不存在或无权管理",
      }, 404);
    }

    // 检查同一节点是否已经登记相同模型 ID
    const existing = await env.DB.prepare(`
      SELECT id
      FROM node_model_instances
      WHERE node_id = ? AND model_id = ?
      LIMIT 1
    `)
      .bind(nodeId, modelId)
      .first();

    if (existing) {
      return json({
        success: false,
        message: "该节点已经登记过此模型 ID",
      }, 409);
    }

    const now = Math.floor(Date.now() / 1000);
    const id = crypto.randomUUID();

    await env.DB.prepare(`
      INSERT INTO node_model_instances (
        id,
        owner_id,
        node_id,
        model_id,
        model_name,
        runtime,
        model_version,
        status,
        last_reported_at,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'unreported', NULL, ?, ?)
    `)
      .bind(
        id,
        auth.user.id,
        nodeId,
        modelId,
        modelName,
        runtime,
        modelVersion,
        now,
        now
      )
      .run();

    return json({
      success: true,
      message: "模型登记成功，等待节点上报运行状态",
      data: {
        id,
        nodeId,
        modelId,
        modelName,
        runtime,
        modelVersion,
        status: "unreported",
        createdAt: now,
      },
    }, 201);

  } catch (error) {
    return json({
      success: false,
      message: "登记模型失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}