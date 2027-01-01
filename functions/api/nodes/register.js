// functions/api/nodes/register.js

const json = (data, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

// 读取 Cookie
function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";

  const item = cookie
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + "="));

  return item ? item.substring(name.length + 1) : null;
}

// Base64URL 解码
function base64UrlDecode(input) {
  const base64 = input
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);

  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

// 验证 JWT
async function verifyJwt(token, secret) {
  try {
    const parts = token.split(".");

    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, signaturePart] = parts;

    const header = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(headerPart))
    );

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(payloadPart))
    );

    if (header.alg !== "HS256" || header.typ !== "JWT") {
      return null;
    }

    if (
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

    const signature = base64UrlDecode(signaturePart);

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      new TextEncoder().encode(
        headerPart + "." + payloadPart
      )
    );

    return valid ? payload : null;
  } catch {
    return null;
  }
}

// SHA-256 哈希
async function sha256(value) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );

  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// 生成安全随机 Token
function generateToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));

  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  const encoded = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");

  return "lg_node_" + encoded;
}

export async function onRequestPost({ request, env }) {
  try {
    // 1. 检查数据库和密钥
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

    // 2. 验证登录 Cookie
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

    // 3. 查询当前用户
    const user = await env.DB.prepare(`
      SELECT id, username, status, token_version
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

    // 4. 读取注册参数
    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        success: false,
        message: "请求数据格式错误",
      }, 400);
    }

    const name = typeof body.name === "string"
      ? body.name.trim()
      : "";

    const platform = typeof body.platform === "string"
      ? body.platform.trim().toLowerCase()
      : "unknown";

    if (!name || name.length > 60) {
      return json({
        success: false,
        message: "节点名称不能为空，且不能超过 60 个字符",
      }, 400);
    }

    const allowedPlatforms = [
      "android",
      "windows",
      "linux",
      "macos",
      "web",
      "unknown",
    ];

    if (!allowedPlatforms.includes(platform)) {
      return json({
        success: false,
        message: "不支持的节点平台",
      }, 400);
    }

    // 5. 生成节点凭据
    const nodeId = crypto.randomUUID();
    const nodeToken = generateToken();
    const tokenHash = await sha256(nodeToken);

    const now = Math.floor(Date.now() / 1000);

    // 6. 写入 D1
    await env.DB.prepare(`
      INSERT INTO ai_nodes (
        id,
        owner_id,
        name,
        platform,
        token_hash,
        last_seen_at,
        created_at,
        updated_at,
        deleted_at
      )
      VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL)
    `)
      .bind(
        nodeId,
        user.id,
        name,
        platform,
        tokenHash,
        now,
        now
      )
      .run();

    // 7. 返回节点信息
    // 注意：nodeToken 只在创建时返回一次
    return json({
      success: true,
      message: "节点注册成功，请妥善保存节点 Token",
      data: {
        node: {
          id: nodeId,
          name,
          platform,
          status: "offline",
          createdAt: now,
        },
        credentials: {
          nodeId,
          token: nodeToken,
        },
      },
    }, 201);

  } catch (error) {
    return json({
      success: false,
      message: "节点注册失败",
      error: error instanceof Error
        ? error.message
        : "未知错误",
    }, 500);
  }
}