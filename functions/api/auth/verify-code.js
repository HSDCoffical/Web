
const CODE_EXPIRES = 5 * 60;
const MAX_ATTEMPTS = 5;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function hashCode(email, code, secret) {
  const data = new TextEncoder().encode(
    `${email}:${code}:${secret}`
  );

  const digest = await crypto.subtle.digest("SHA-256", data);

  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;

  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.AUTH_JWT_SECRET) {
    return json({
      success: false,
      message: "服务配置不完整",
    }, 500);
  }

  const origin = request.headers.get("Origin");

  if (origin && origin !== new URL(request.url).origin) {
    return json({
      success: false,
      message: "请求来源不合法",
    }, 403);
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

  const email = typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";

  const code = typeof body.code === "string"
    ? body.code.trim()
    : "";

  const purpose = body.purpose;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return json({
      success: false,
      message: "邮箱地址格式不正确",
    }, 400);
  }

  if (!/^\d{6}$/.test(code)) {
    return json({
      success: false,
      message: "请输入正确的 6 位验证码",
    }, 400);
  }

  // 目前只开放注册验证码核验
  if (purpose !== "register") {
    return json({
      success: false,
      message: "暂不支持该验证码用途",
    }, 400);
  }

  try {
    const now = Math.floor(Date.now() / 1000);

    const record = await env.DB.prepare(`
      SELECT id, code_hash, expires_at, attempts, used_at
      FROM email_verification_codes
      WHERE email_key = ?
        AND purpose = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).bind(email, purpose).first();

    if (!record) {
      return json({
        success: false,
        message: "请先获取验证码",
      }, 404);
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

    if (record.attempts >= MAX_ATTEMPTS) {
      return json({
        success: false,
        message: "验证码尝试次数已达到上限，请重新获取",
      }, 429);
    }

    const inputHash = await hashCode(
      email,
      code,
      env.AUTH_JWT_SECRET
    );

    if (!safeEqual(inputHash, record.code_hash)) {
      const result = await env.DB.prepare(`
        UPDATE email_verification_codes
        SET attempts = attempts + 1
        WHERE id = ?
          AND used_at IS NULL
          AND expires_at > ?
          AND attempts < ?
      `).bind(record.id, now, MAX_ATTEMPTS).run();

      const updated = await env.DB.prepare(`
        SELECT attempts
        FROM email_verification_codes
        WHERE id = ?
      `).bind(record.id).first();

      const attempts = updated?.attempts ?? MAX_ATTEMPTS;

      return json({
        success: false,
        message: attempts >= MAX_ATTEMPTS
          ? "验证码错误次数过多，请重新获取"
          : "验证码错误",
        remainingAttempts: Math.max(0, MAX_ATTEMPTS - attempts),
      }, attempts >= MAX_ATTEMPTS ? 429 : 400);
    }

    // 原子更新，防止同一验证码被重复使用
    const result = await env.DB.prepare(`
      UPDATE email_verification_codes
      SET used_at = ?
      WHERE id = ?
        AND used_at IS NULL
        AND expires_at > ?
        AND attempts < ?
    `).bind(now, record.id, now, MAX_ATTEMPTS).run();

    if (!result.meta || result.meta.changes !== 1) {
      return json({
        success: false,
        message: "验证码已失效或已经使用",
      }, 400);
    }

    return json({
      success: true,
      message: "验证码验证成功",
      email,
    });

  } catch (error) {
    console.error("验证码核验异常", error);

    return json({
      success: false,
      message: "验证码服务暂时不可用",
    }, 500);
  }
}
