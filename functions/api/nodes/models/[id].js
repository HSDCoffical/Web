// functions/api/nodes/models/[id].js

import { getAuthenticatedUser } from "../../../_lib/auth.js";

const json = (data, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

// DELETE：删除自己登记的模型实例
export async function onRequestDelete({
  request,
  env,
  params
}) {
  try {
    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({
        success: false,
        message: auth.error,
      }, auth.status);
    }

    const id = typeof params?.id === "string"
      ? params.id.trim()
      : "";

    if (!id || id.length > 100) {
      return json({
        success: false,
        message: "模型实例 ID 无效",
      }, 400);
    }

    const result = await env.DB.prepare(`
      DELETE FROM node_model_instances
      WHERE
        id = ?
        AND owner_id = ?
        AND EXISTS (
          SELECT 1
          FROM ai_nodes
          WHERE
            ai_nodes.id = node_model_instances.node_id
            AND ai_nodes.owner_id = ?
        )
    `)
      .bind(id, auth.user.id, auth.user.id)
      .run();

    if (!result.meta || result.meta.changes !== 1) {
      return json({
        success: false,
        message: "模型实例不存在或无权删除",
      }, 404);
    }

    return json({
      success: true,
      message: "模型实例已删除",
      data: {
        id,
        deletedAt: Math.floor(Date.now() / 1000),
      },
    });

  } catch (error) {
    return json({
      success: false,
      message: "删除模型实例失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}