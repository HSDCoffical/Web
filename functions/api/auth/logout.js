function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie":
        "auth_token=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
    },
  });
}

function base64UrlDecode(value) {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded =
    base64 + "=".repeat((4 - base64.length % 4) % 4);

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
  try {
    const parts = token.split(".");

    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, signaturePart] = parts;

    const header = decodeJson(headerPart);
    const payload = decodeJson(payloadPart);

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
  } catch {
    return null;
  }
}

export async function onRequestPost({ request, env }) {
  const clearCookie = () =>
    json({
      success: true,
      message: "退出登录成功。",
    });

  try {
    const origin = request.headers.get("Origin");

    if (origin && origin !== new URL(request.url).origin) {
      return json({
        success: false,
        message: "请求来源不合法。",
      }, 403);
    }

    if (!env.DB || !env.AUTH_JWT_SECRET) {
      return json({
        success: false,
        message: "认证服务暂时不可用。",
      }, 503);
    }

    const token = getCookie(request, "auth_token");

    // 没有令牌时也允许清除 Cookie
    if (!token) {
      return clearCookie();
    }

    const payload = await verifyJwt(
      token,
      env.AUTH_JWT_SECRET
    );

    // 无效或过期令牌只清除 Cookie
    if (!payload) {
      return clearCookie();
    }

    // 增加令牌版本，撤销该用户之前签发的 JWT
    await env.DB
      .prepare(`
        UPDATE users
        SET token_version = token_version + 1,
            updated_at = ?
        WHERE id = ?
          AND token_version = ?
      `)
      .bind(
        Math.floor(Date.now() / 1000),
        payload.sub,
        payload.ver
      )
      .run();

    return clearCookie();

  } catch (error) {
    console.error("退出登录异常：", error);

    return json({
      success: false,
      message: "退出登录失败。",
    }, 500);
  }
}