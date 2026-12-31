const ITERATIONS = 310000;
const SALT_LENGTH = 16;
const HASH_LENGTH = 32;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function toBase64(bytes) {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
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

  return toBase64(new Uint8Array(bits));
}

export async function onRequestPost({ request, env }) {
  try {
    // 检查数据库绑定
    if (!env.DB) {
      return json({
        success: false,
        message: "数据库连接不可用。",
      }, 503);
    }

    // 防止其他网站跨站提交注册请求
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

    const usernameLength = Array.from(username).length;
    const passwordLength = Array.from(password).length;

    // 用户名校验：允许中文、字母、数字、下划线和连字符
    if (
      usernameLength < 3 ||
      usernameLength > 32 ||
      !/^[\p{L}\p{N}_-]+$/u.test(username)
    ) {
      return json({
        success: false,
        message: "用户名须为 3～32 个字符，只能包含中文、字母、数字、下划线或连字符。",
      }, 400);
    }

    // 密码校验
    if (passwordLength < 10 || passwordLength > 128) {
      return json({
        success: false,
        message: "密码长度必须为 10～128 个字符。",
      }, 400);
    }

    // 规范化用户名，避免大小写或兼容字符导致重复注册
    const usernameKey = username.normalize("NFKC").toLowerCase();

    // 检查用户名是否已存在
    const existingUser = await env.DB
      .prepare(
        "SELECT id FROM users WHERE username_key = ? LIMIT 1"
      )
      .bind(usernameKey)
      .first();

    if (existingUser) {
      return json({
        success: false,
        message: "该用户名已被注册。",
      }, 409);
    }

    // 生成随机盐
    const salt = crypto.getRandomValues(
      new Uint8Array(SALT_LENGTH)
    );

    // 计算密码哈希
    const passwordHash = await hashPassword(password, salt);

    const userId = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);

    // 保存用户
    await env.DB
      .prepare(`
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
          last_login_at
        )
        VALUES (?, ?, ?, ?, ?, '', 'active', 0, ?, ?, NULL)
      `)
      .bind(
        userId,
        username,
        usernameKey,
        passwordHash,
        toBase64(salt),
        now,
        now
      )
      .run();

    return json({
      success: true,
      message: "注册成功。",
      user: {
        id: userId,
        username,
        avatar: "",
      },
    }, 201);

  } catch (error) {
    console.error("用户注册异常：", error);

    return json({
      success: false,
      message: "注册失败。",
      debug: String(error?.message || error),
    }, 500);
  }
}