
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const item = cookie
    .split(";")
    .map(v => v.trim())
    .find(v => v.startsWith(name + "="));

  return item ? item.slice(name.length + 1) : null;
}

function base64UrlDecode(value) {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat(
    (4 - base64.length % 4) % 4
  );

  return Uint8Array.from(
    atob(padded),
    c => c.charCodeAt(0)
  );
}

function decodeJson(value) {
  return JSON.parse(
    new TextDecoder().decode(base64UrlDecode(value))
  );
}

async function verifyJwt(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerPart, payloadPart, signaturePart] = parts;

  let header;
  let payload;

  try {
    header = decodeJson(headerPart);
    payload = decodeJson(payloadPart);
  } catch {
    return null;
  }

  if (
    header.alg !== "HS256" ||
    header.typ !== "JWT" ||
    typeof payload.sub !== "string" ||
    typeof payload.exp !== "number" ||
    typeof payload.ver !== "number"
  ) {
    return null;
  }

  if (payload.exp <= Math.floor(Date.now() / 1000)) {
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
      `${headerPart}.${payloadPart}`
    )
  );

  return valid ? payload : null;
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DB || !env.AUTH_JWT_SECRET) {
      return json({
        success: false,
        message: "网络服务配置不完整。",
      }, 503);
    }

    // 验证登录状态
    const token = getCookie(request, "auth_token");

    if (!token) {
      return json({
        success: false,
        message: "请先登录。",
      }, 401);
    }

    const payload = await verifyJwt(
      token,
      env.AUTH_JWT_SECRET
    );

    if (!payload) {
      return json({
        success: false,
        message: "登录状态已失效，请重新登录。",
      }, 401);
    }

    // 检查用户是否仍然有效
    const user = await env.DB.prepare(`
      SELECT id, status, token_version
      FROM users
      WHERE id = ?
      LIMIT 1
    `).bind(payload.sub).first();

    if (
      !user ||
      user.status !== "active" ||
      user.token_version !== payload.ver
    ) {
      return json({
        success: false,
        message: "账号不存在或登录状态已失效。",
      }, 401);
    }

    // 数据库连接测试
    const database = await env.DB
      .prepare("SELECT 1 AS connected")
      .first();

    if (database?.connected !== 1) {
      throw new Error("D1 数据库连接异常");
    }

    const now = Math.floor(Date.now() / 1000);
    const onlineThreshold = now - 90;

    // 仅统计当前用户未删除的节点
    const stats = await env.DB.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(
          CASE
            WHEN last_seen_at >= ? THEN 1
            ELSE 0
          END
        ) AS online
      FROM ai_nodes
      WHERE owner_id = ?
        AND deleted_at IS NULL
    `).bind(
      onlineThreshold,
      user.id
    ).first();

    const total = Number(stats?.total || 0);
    const online = Number(stats?.online || 0);
    const offline = Math.max(0, total - online);

    let networkStatus = "offline";
    let networkMessage = "暂无在线节点";

    if (online > 0) {
      networkStatus = "online";
      networkMessage = "网络运行正常";
    } else if (total > 0) {
      networkStatus = "warning";
      networkMessage = "节点均处于离线状态";
    }

    return json({
      success: true,
      data: {
        nodes: {
          total,
          online,
          offline,
        },
        network: {
          status: networkStatus,
          message: networkMessage,
        },
        database: "connected",
        checkedAt: now,
        onlineThreshold: 90,
      },
    });

  } catch (error) {
    console.error("AI Network 总览接口异常：", error);

    return json({
      success: false,
      message: "获取网络总览数据失败。",
      error: String(error?.message || error),
    }, 500);
  }
}
