const ITERATIONS = 100000;
const HASH_LENGTH = 32;
const TOKEN_EXPIRES_IN = 7 * 24 * 60 * 60;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

function toBase64Url(bytes) {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function encodeJson(value) {
  return toBase64Url(
    new TextEncoder().encode(JSON.stringify(value))
  );
}

async function hashPassword(password, salt) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt,
      iterations: ITERATIONS,
    },
    key,
    HASH_LENGTH * 8
  );

  return new Uint8Array(bits);
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;

  let result = 0;

  for (let i = 0; i < a.length; i++) {
    result |= a[i] ^ b[i];
  }

  return result === 0;
}

async function signJwt(payload, secret) {
  const header = encodeJson({
    alg: "HS256",
    typ: "JWT",
  });

  const body = encodeJson(payload);
  const unsignedToken = `${header}.${body}`;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(unsignedToken)
  );

  return `${unsignedToken}.${toBase64Url(
    new Uint8Array(signature)
  )}`;
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DB) {
      return json({
        success: false,
        message: "数据库连接不可用。",
      }, 503);
    }

    if (!env.AUTH_JWT_SECRET || env.AUTH_JWT_SECRET.length < 32) {
      return json({
        success: false,
        message: "JWT 签名密钥未正确配置。",
      }, 503);
    }

    const origin = request.headers.get("Origin");

    if (origin && origin !== new URL(request.url).origin) {
      return json({
        success: false,
        message: "请求来源不合法。",
      }, 403);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        success: false,
        message: "请求数据格式错误。",
      }, 400);
    }

    const username =
      typeof body.username === "string"
        ? body.username.trim()
        : "";

    const password =
      typeof body.password === "string"
        ? body.password
        : "";

    if (
      !username ||
      username.length > 128 ||
      !password ||
      password.length > 128
    ) {
      return json({
        success: false,
        message: "用户名或密码格式错误。",
      }, 400);
    }

    const usernameKey = username.normalize("NFKC").toLowerCase();

    const user = await env.DB
      .prepare(`
        SELECT
          id,
          username,
          password_hash,
          password_salt,
          status,
          token_version
        FROM users
        WHERE username_key = ?
        LIMIT 1
      `)
      .bind(usernameKey)
      .first();

    if (!user) {
      return json({
        success: false,
        message: "用户名或密码错误。",
      }, 401);
    }

    if (user.status !== "active") {
      return json({
        success: false,
        message: "账号当前不可用。",
      }, 403);
    }

    const salt = fromBase64(user.password_salt);

    const calculatedHash = await hashPassword(password, salt);
    const storedHash = fromBase64(user.password_hash);

    if (!constantTimeEqual(calculatedHash, storedHash)) {
      return json({
        success: false,
        message: "用户名或密码错误。",
      }, 401);
    }

    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + TOKEN_EXPIRES_IN;

    const token = await signJwt({
      sub: user.id,
      username: user.username,
      ver: user.token_version,
      iat: now,
      exp: expiresAt,
    }, env.AUTH_JWT_SECRET);

    await env.DB
      .prepare(`
        UPDATE users
        SET last_login_at = ?, updated_at = ?
        WHERE id = ?
      `)
      .bind(now, now, user.id)
      .run();

    const cookie = [
      `auth_token=${token}`,
      "HttpOnly",
      "Secure",
      "SameSite=Lax",
      "Path=/",
      `Max-Age=${TOKEN_EXPIRES_IN}`,
    ].join("; ");

    return json({
      success: true,
      message: "登录成功。",
      user: {
        id: user.id,
        username: user.username,
        avatar: "",
      },
      expiresAt,
    }, 200, {
      "Set-Cookie": cookie,
    });

  } catch (error) {
    console.error("用户登录异常：", error);

    return json({
      success: false,
      message: "登录失败，服务器暂时无法处理请求。",
    }, 500);
  }
}