
function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";

  const item = cookie
    .split(";")
    .map(value => value.trim())
    .find(value => value.startsWith(name + "="));

  return item ? item.slice(name.length + 1) : null;
}

function decodeBase64Url(value) {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat(
    (4 - base64.length % 4) % 4
  );

  return Uint8Array.from(
    atob(padded),
    character => character.charCodeAt(0)
  );
}

async function verifyJwt(token, secret) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, signaturePart] = parts;

    const header = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(headerPart))
    );

    const payload = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(payloadPart))
    );

    if (
      header.alg !== "HS256" ||
      header.typ !== "JWT" ||
      typeof payload.sub !== "string" ||
      typeof payload.exp !== "number" ||
      typeof payload.ver !== "number" ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signaturePart),
      new TextEncoder().encode(
        `${headerPart}.${payloadPart}`
      )
    );

    return valid ? payload : null;
  } catch {
    return null;
  }
}

export async function getAuthenticatedUser(request, env) {
  if (
    !env.DB ||
    !env.AUTH_JWT_SECRET ||
    env.AUTH_JWT_SECRET.length < 32
  ) {
    return {
      error: "认证服务暂时不可用",
      status: 503
    };
  }

  const token = getCookie(request, "auth_token");

  if (!token) {
    return {
      error: "请先登录",
      status: 401
    };
  }

  const payload = await verifyJwt(
    token,
    env.AUTH_JWT_SECRET
  );

  if (!payload) {
    return {
      error: "登录状态无效或已过期",
      status: 401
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

  if (
    !user ||
    user.status !== "active" ||
    user.token_version !== payload.ver
  ) {
    return {
      error: "账号不存在、已停用或登录状态失效",
      status: 401
    };
  }

  return { user };
}
