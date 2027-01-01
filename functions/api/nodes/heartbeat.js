// functions/api/nodes/heartbeat.js

const json = (data, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

async function sha256(value) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );

  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DB) {
      return json({
        success: false,
        message: "数据库未配置",
      }, 503);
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

    const nodeToken = typeof body.token === "string"
      ? body.token.trim()
      : "";

    if (!nodeId || !nodeToken) {
      return json({
        success: false,
        message: "缺少节点 ID 或 Token",
      }, 400);
    }

    if (
      nodeId.length > 100 ||
      nodeToken.length > 200
    ) {
      return json({
        success: false,
        message: "节点凭据格式无效",
      }, 400);
    }

    const tokenHash = await sha256(nodeToken);

    const now = Math.floor(Date.now() / 1000);

    const result = await env.DB.prepare(`
      UPDATE ai_nodes
      SET
        last_seen_at = ?,
        updated_at = ?
      WHERE
        id = ?
        AND token_hash = ?
        AND deleted_at IS NULL
    `)
      .bind(now, now, nodeId, tokenHash)
      .run();

    if (!result.meta || result.meta.changes !== 1) {
      return json({
        success: false,
        message: "节点身份验证失败",
      }, 401);
    }

    const node = await env.DB.prepare(`
      SELECT id, name, platform, last_seen_at
      FROM ai_nodes
      WHERE id = ?
      LIMIT 1
    `)
      .bind(nodeId)
      .first();

    return json({
      success: true,
      message: "节点心跳成功",
      data: {
        node: {
          id: node.id,
          name: node.name,
          platform: node.platform,
          status: "online",
          lastSeenAt: node.last_seen_at,
        },
        serverTime: now,
        nextHeartbeat: 30,
      },
    });

  } catch (error) {
    return json({
      success: false,
      message: "节点心跳处理失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}