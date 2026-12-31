function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function base64UrlDecode(value) {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);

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

function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";

  const item = cookie
    .split(";")
    .map(v => v.trim())
    .find(v => v.startsWith(name + "="));

  return item ? item.slice(name.length + 1) : null;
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
    header.typ !== "JWT"
  ) {
    return null;
  }

  if (
    typeof payload.sub !== "string" ||
    typeof payload.exp !== "number" ||
    typeof payload.ver !== "number"
  ) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);

  if (payload.exp <= now) return null;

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
        authenticated: false,
        message: "认证服务暂时不可用。",
      }, 503);
    }

    const token = getCookie(request, "auth_token");

    if (!token) {
      return json({
        success: true,
        authenticated: false,
        message: "当前未登录。",
      });
    }

    const payload = await verifyJwt(
      token,
      env.AUTH_JWT_SECRET
    );

    if (!payload) {
      return json({
        success: true,
        authenticated: false,
        message: "登录状态已失效，请重新登录。",
      });
    }

    const user = await env.DB
      .prepare(`
        SELECT
          id,
          username,
          avatar,
          status,
          token_version
        FROM users
        WHERE id = ?
        LIMIT 1
      `)
      .bind(payload.sub)
      .first();

    if (
      !user ||
      user.status !== "active" ||
      user.token_version !== payload.ver
    ) {
      return json({
        success: true,
        authenticated: false,
        message: "账号不存在或登录状态已失效。",
      });
    }

    return json({
      success: true,
      authenticated: true,
      user: {
        id: user.id,
        username: user.username,
        avatar: user.avatar || "",
      },
      expiresAt: payload.exp,
    });

  } catch (error) {
    console.error("登录状态验证异常：", error);

    return json({
      success: false,
      authenticated: false,
      message: "登录状态验证失败。",
    }, 500);
  }
}