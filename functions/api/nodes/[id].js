// functions/api/nodes/[id].js

const json = (data, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";

  const item = cookie
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + "="));

  return item ? item.substring(name.length + 1) : null;
}

function base64UrlDecode(input) {
  const base64 = input
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat(
    (4 - base64.length % 4) % 4
  );

  return Uint8Array.from(
    atob(padded),
    (c) => c.charCodeAt(0)
  );
}

async function verifyJwt(token, secret) {
  try {
    const parts = token.split(".");

    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, signaturePart] = parts;

    const header = JSON.parse(
      new TextDecoder().decode(
        base64UrlDecode(headerPart)
      )
    );

    const payload = JSON.parse(
      new TextDecoder().decode(
        base64UrlDecode(payloadPart)
      )
    );

    if (
      header.alg !== "HS256" ||
      header.typ !== "JWT" ||
      !payload.sub ||
      typeof payload.exp !== "number" ||
      typeof payload.ver !== "number" ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      {
        name: "HMAC",
        hash: "SHA-256",
      },
      false,
      ["verify"]
    );

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signaturePart),
      new TextEncoder().encode(
        headerPart + "." + payloadPart
      )
    );

    return valid ? payload : null;
  } catch {
    return null;
  }
}

export async function onRequestDelete({ request, env, params }) {
  try {
    // 1. 检查配置
    if (!env.DB) {
      return json({
        success: false,
        message: "数据库未配置",
      }, 503);
    }

    if (
      !env.AUTH_JWT_SECRET ||
      env.AUTH_JWT_SECRET.length < 32
    ) {
      return json({
        success: false,
        message: "认证服务配置异常",
      }, 503);
    }

    // 2. 验证用户登录
    const authToken = getCookie(request, "auth_token");

    if (!authToken) {
      return json({
        success: false,
        message: "请先登录",
      }, 401);
    }

    const payload = await verifyJwt(
      authToken,
      env.AUTH_JWT_SECRET
    );

    if (!payload) {
      return json({
        success: false,
        message: "登录状态无效或已过期",
      }, 401);
    }

    // 3. 验证用户状态
    const user = await env.DB.prepare(`
      SELECT id, status, token_version
      FROM users
      WHERE id = ?
      LIMIT 1
    `)
      .bind(payload.sub)
      .first();

    if (!user || user.status !== "active") {
      return json({
        success: false,
        message: "用户不存在或账号已停用",
      }, 401);
    }

    if (user.token_version !== payload.ver) {
      return json({
        success: false,
        message: "登录凭据已失效，请重新登录",
      }, 401);
    }

    // 4. 获取节点 ID
    const nodeId = typeof params?.id === "string"
      ? params.id.trim()
      : "";

    if (!nodeId || nodeId.length > 100) {
      return json({
        success: false,
        message: "节点 ID 无效",
      }, 400);
    }

    // 5. 软删除，只允许删除自己的节点
    const now = Math.floor(Date.now() / 1000);

    const result = await env.DB.prepare(`
      UPDATE ai_nodes
      SET
        deleted_at = ?,
        updated_at = ?
      WHERE
        id = ?
        AND owner_id = ?
        AND deleted_at IS NULL
    `)
      .bind(now, now, nodeId, user.id)
      .run();

    if (!result.meta || result.meta.changes !== 1) {
      return json({
        success: false,
        message: "节点不存在或无权删除",
      }, 404);
    }

    return json({
      success: true,
      message: "节点已删除，原节点凭据已失效",
      data: {
        nodeId,
        deletedAt: now,
      },
    });

  } catch (error) {
    return json({
      success: false,
      message: "删除节点失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}