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

async function authenticate(request, env) {
  if (!env.DB) {
    return {
      error: json({
        success: false,
        message: "数据库未配置",
      }, 503),
    };
  }

  if (
    !env.AUTH_JWT_SECRET ||
    env.AUTH_JWT_SECRET.length < 32
  ) {
    return {
      error: json({
        success: false,
        message: "认证服务配置异常",
      }, 503),
    };
  }

  const authToken = getCookie(request, "auth_token");

  if (!authToken) {
    return {
      error: json({
        success: false,
        message: "请先登录",
      }, 401),
    };
  }

  const payload = await verifyJwt(
    authToken,
    env.AUTH_JWT_SECRET
  );

  if (!payload) {
    return {
      error: json({
        success: false,
        message: "登录状态无效或已过期",
      }, 401),
    };
  }

  const user = await env.DB.prepare(`
    SELECT id, username, status, token_version
    FROM users
    WHERE id = ?
    LIMIT 1
  `)
    .bind(payload.sub)
    .first();

  if (!user || user.status !== "active") {
    return {
      error: json({
        success: false,
        message: "用户不存在或账号已停用",
      }, 401),
    };
  }

  if (user.token_version !== payload.ver) {
    return {
      error: json({
        success: false,
        message: "登录凭据已失效，请重新登录",
      }, 401),
    };
  }

  return { user };
}

// GET：查询节点详情
export async function onRequestGet({ request, env, params }) {
  try {
    const auth = await authenticate(request, env);

    if (auth.error) return auth.error;

    const nodeId = typeof params?.id === "string"
      ? params.id.trim()
      : "";

    if (!nodeId || nodeId.length > 100) {
      return json({
        success: false,
        message: "节点 ID 无效",
      }, 400);
    }

    const node = await env.DB.prepare(`
      SELECT
        id,
        owner_id,
        name,
        platform,
        last_seen_at,
        created_at,
        updated_at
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
        message: "节点不存在或无权查看",
      }, 404);
    }

    const now = Math.floor(Date.now() / 1000);
    const onlineThreshold = 90;

    const online =
      typeof node.last_seen_at === "number" &&
      node.last_seen_at >= now - onlineThreshold;

    return json({
      success: true,
      message: "节点详情获取成功",
      data: {
        node: {
          id: node.id,
          name: node.name,
          platform: node.platform,
          status: online ? "online" : "offline",
          lastSeenAt: node.last_seen_at,
          createdAt: node.created_at,
          updatedAt: node.updated_at,
        },
        owner: {
          id: auth.user.id,
          username: auth.user.username,
        },
        onlineThreshold,
        checkedAt: now,
      },
    });

  } catch (error) {
    return json({
      success: false,
      message: "获取节点详情失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}

// DELETE：软删除节点
export async function onRequestDelete({ request, env, params }) {
  try {
    const auth = await authenticate(request, env);

    if (auth.error) return auth.error;

    const nodeId = typeof params?.id === "string"
      ? params.id.trim()
      : "";

    if (!nodeId || nodeId.length > 100) {
      return json({
        success: false,
        message: "节点 ID 无效",
      }, 400);
    }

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
      .bind(now, now, nodeId, auth.user.id)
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