const PBKDF2_ITERATIONS = 100000;
const HASH_LENGTH = 32;
const encoder = new TextEncoder();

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

function normalizeEmail(value) {
  return String(value || "").trim().normalize("NFKC").toLowerCase();
}

function validEmail(email) {
  return email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

async function hashCode(email, code, secret) {
  const data = encoder.encode(`${secret}:${email}:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return toHex(digest);
}

async function hashPassword(password, salt) {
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
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    key,
    HASH_LENGTH * 8
  );

  return new Uint8Array(bits);
}

function checkOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!checkOrigin(request)) {
      return json({ success: false, message: "请求来源不合法" }, 403);
    }

    if (!env.DB || !env.AUTH_JWT_SECRET ||
        env.AUTH_JWT_SECRET.length < 32) {
      return json({ success: false, message: "服务配置不完整" }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ success: false, message: "请求数据格式错误" }, 400);
    }

    const email = normalizeEmail(body.email);
    const code = String(body.code || "").trim();
    const password = typeof body.password === "string"
      ? body.password
      : "";

    if (!validEmail(email)) {
      return json({ success: false, message: "邮箱格式不正确" }, 400);
    }

    if (!/^\d{6}$/.test(code)) {
      return json({ success: false, message: "请输入 6 位验证码" }, 400);
    }

    if (password.length < 10 || password.length > 128) {
      return json({
        success: false,
        message: "新密码长度必须为 10–128 位",
      }, 400);
    }

    const now = Math.floor(Date.now() / 1000);

    const record = await env.DB.prepare(`
      SELECT
        id,
        user_id,
        email_key,
        code_hash,
        expires_at,
        attempts,
        used_at
      FROM password_reset_codes
      WHERE email_key = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).bind(email).first();

    if (!record) {
      return json({
        success: false,
        message: "验证码不存在，请重新获取",
      }, 400);
    }

    if (record.used_at !== null) {
      return json({
        success: false,
        message: "验证码已经使用，请重新获取",
      }, 400);
    }

    if (record.expires_at <= now) {
      return json({
        success: false,
        message: "验证码已过期，请重新获取",
      }, 400);
    }

    if (record.attempts >= 5) {
      return json({
        success: false,
        message: "验证码尝试次数已达上限，请重新获取",
      }, 429);
    }

    const calculatedCodeHash = await hashCode(
      email,
      code,
      env.AUTH_JWT_SECRET
    );

    if (calculatedCodeHash !== record.code_hash) {
      await env.DB.prepare(`
        UPDATE password_reset_codes
        SET attempts = attempts + 1
        WHERE id = ?
          AND used_at IS NULL
          AND attempts < 5
      `).bind(record.id).run();

      return json({
        success: false,
        message: "验证码错误，请检查后重试",
      }, 400);
    }

    // 生成与登录接口兼容的 PBKDF2 密码数据。
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordHash = await hashPassword(password, salt);

    // login.js 使用 Base64 解码，因此这里也保存 Base64。
    const passwordSaltBase64 = toBase64(salt);
    const passwordHashBase64 = toBase64(passwordHash);

    // 在同一事务中消费验证码并更新密码。
    const consumeCode = env.DB.prepare(`
      UPDATE password_reset_codes
      SET used_at = ?
      WHERE id = ?
        AND user_id = ?
        AND email_key = ?
        AND used_at IS NULL
        AND expires_at > ?
        AND attempts < 5
        AND code_hash = ?
    `).bind(
      now,
      record.id,
      record.user_id,
      email,
      now,
      calculatedCodeHash
    );

    const updatePassword = env.DB.prepare(`
      UPDATE users
      SET
        password_hash = ?,
        password_salt = ?,
        token_version = token_version + 1,
        updated_at = ?
      WHERE id = ?
        AND email_key = ?
        AND status = 'active'
        AND EXISTS (
          SELECT 1
          FROM password_reset_codes
          WHERE id = ?
            AND used_at = ?
            AND user_id = ?
        )
    `).bind(
      passwordHashBase64,
      passwordSaltBase64,
      now,
      record.user_id,
      email,
      record.id,
      now,
      record.user_id
    );

    const results = await env.DB.batch([
      consumeCode,
      updatePassword,
    ]);

    const consumed = results[0]?.meta?.changes ?? 0;
    const updated = results[1]?.meta?.changes ?? 0;

    if (consumed !== 1 || updated !== 1) {
      return json({
        success: false,
        message: "验证码状态已变化，请重新获取验证码",
      }, 409);
    }

    return json({
      success: true,
      message: "密码重置成功，请使用新密码登录",
    }, 200, {
      "Set-Cookie": "auth_token=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
    });

  } catch (error) {
    console.error("reset-password error:", error?.message || error);

    return json({
      success: false,
      message: "密码重置服务暂时不可用，请稍后重试",
    }, 500);
  }
}