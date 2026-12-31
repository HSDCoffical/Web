const PBKDF2_ITERATIONS = 100000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function validUsername(username) {
  return typeof username === "string" &&
    /^[\p{L}\p{N}_-]{3,32}$/u.test(username);
}

function validEmail(email) {
  return typeof email === "string" &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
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
    256
  );

  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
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

  const username = typeof body.username === "string"
    ? body.username.trim()
    : "";

  const email = typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";

  const password = typeof body.password === "string"
    ? body.password
    : "";

  if (!validUsername(username)) {
    return json({
      success: false,
      message: "用户名需要为 3–32 位，支持中文、字母、数字、下划线和连字符",
    }, 400);
  }

  if (!validEmail(email)) {
    return json({
      success: false,
      message: "请输入正确的邮箱地址",
    }, 400);
  }

  if (password.length < 10 || password.length > 128) {
    return json({
      success: false,
      message: "密码长度必须为 10–128 位",
    }, 400);
  }

  const usernameKey = username.normalize("NFKC").toLowerCase();
  const emailKey = email;

  try {
    const now = Math.floor(Date.now() / 1000);

    // 检查用户名是否已经存在
    const existingUsername = await env.DB.prepare(`
      SELECT id FROM users
      WHERE username_key = ?
      LIMIT 1
    `).bind(usernameKey).first();

    if (existingUsername) {
      return json({
        success: false,
        message: "该用户名已经被使用",
      }, 409);
    }

    // 检查邮箱是否已经绑定
    const existingEmail = await env.DB.prepare(`
      SELECT id FROM users
      WHERE email_key = ?
      LIMIT 1
    `).bind(emailKey).first();

    if (existingEmail) {
      return json({
        success: false,
        message: "该邮箱已经绑定其他账号",
      }, 409);
    }

    // 获取该邮箱最新一条注册验证码记录
    const verification = await env.DB.prepare(`
      SELECT id, expires_at, verified_at, used_at
      FROM email_verification_codes
      WHERE email_key = ?
        AND purpose = 'register'
      ORDER BY created_at DESC
      LIMIT 1
    `).bind(emailKey).first();

    if (!verification) {
      return json({
        success: false,
        message: "请先获取并验证邮箱验证码",
      }, 403);
    }

    if (verification.used_at !== null) {
      return json({
        success: false,
        message: "邮箱验证码已经使用，请重新获取",
      }, 403);
    }

    if (verification.expires_at <= now) {
      return json({
        success: false,
        message: "邮箱验证码已过期，请重新获取",
      }, 403);
    }

    if (verification.verified_at === null) {
      return json({
        success: false,
        message: "请先完成邮箱验证",
      }, 403);
    }

    // 生成密码盐值并计算密码哈希
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordHash = await hashPassword(password, salt);

    const passwordSalt = Array.from(salt)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const userId = crypto.randomUUID();

    // 原子消费验证记录并创建用户。
    // D1 batch 中任一 SQL 失败，整批操作回滚。
    const consumeVerification = env.DB.prepare(`
      UPDATE email_verification_codes
      SET used_at = ?
      WHERE id = ?
        AND used_at IS NULL
        AND verified_at IS NOT NULL
        AND expires_at > ?
    `).bind(now, verification.id, now);

    const createUser = env.DB.prepare(`
      INSERT INTO users (
        id,
        username,
        username_key,
        password_hash,
        password_salt,
        avatar,
        status,
        token_version,
        created_at,
        updated_at,
        email,
        email_key
      )
      SELECT
        ?, ?, ?, ?, ?, '',
        'active', 0, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1
        FROM email_verification_codes
        WHERE id = ?
          AND used_at = ?
          AND verified_at IS NOT NULL
          AND expires_at > ?
      )
    `).bind(
      userId,
      username,
      usernameKey,
      passwordHash,
      passwordSalt,
      now,
      now,
      email,
      emailKey,
      verification.id,
      now,
      now
    );

    const results = await env.DB.batch([
      consumeVerification,
      createUser,
    ]);

    const consumed = results[0]?.meta?.changes ?? 0;
    const created = results[1]?.meta?.changes ?? 0;

    if (consumed !== 1 || created !== 1) {
      return json({
        success: false,
        message: "邮箱验证状态发生变化，请重新获取验证码",
      }, 403);
    }

    return json({
      success: true,
      message: "注册成功",
      user: {
        id: userId,
        username,
        email,
        avatar: "",
      },
    }, 201);

  } catch (error) {
    console.error("注册接口异常", error);

    const errorMessage = String(error?.message || "");

    if (
      errorMessage.includes("UNIQUE constraint failed") ||
      errorMessage.includes("SQLITE_CONSTRAINT")
    ) {
      return json({
        success: false,
        message: "用户名或邮箱已经被使用",
      }, 409);
    }

    return json({
      success: false,
      message: "注册服务暂时不可用，请稍后重试",
    }, 500);
  }
}