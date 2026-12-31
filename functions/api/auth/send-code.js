import { sendCloudMail } from "../../../_lib/cloudmail.js";

const CODE_EXPIRES = 5 * 60;
const SEND_COOLDOWN = 60;
const MAX_SEND_PER_HOUR = 5;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function randomCode() {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return String(array[0] % 1000000).padStart(6, "0");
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

export async function onRequestPost({ request, env }) {
  if (!env.DB) {
    return json({
      success: false,
      message: "数据库未配置",
    }, 500);
  }

  if (!env.AUTH_JWT_SECRET) {
    return json({
      success: false,
      message: "验证码安全配置缺失",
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

  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";

  const purpose =
    body.purpose === "login"
      ? "login"
      : "register";

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return json({
      success: false,
      message: "请输入正确的邮箱地址",
    }, 400);
  }

  try {
    const now = Math.floor(Date.now() / 1000);

    // 登录验证码只允许发送给已注册且正常的用户
    if (purpose === "login") {
      const user = await env.DB.prepare(`
        SELECT id
        FROM users
        WHERE username_key = ?
          AND status = 'active'
        LIMIT 1
      `).bind(email).first();

      if (!user) {
        return json({
          success: false,
          message: "该邮箱尚未绑定账号",
        }, 404);
      }
    }

    // 检查 60 秒冷却时间
    const recent = await env.DB.prepare(`
      SELECT created_at
      FROM email_verification_codes
      WHERE email_key = ?
        AND purpose = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).bind(email, purpose).first();

    if (recent && now - recent.created_at < SEND_COOLDOWN) {
      return json({
        success: false,
        message: "请求过于频繁，请稍后再试",
        retryAfter: SEND_COOLDOWN - (now - recent.created_at),
      }, 429);
    }

    // 检查每小时发送次数
    const countResult = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM email_verification_codes
      WHERE email_key = ?
        AND purpose = ?
        AND created_at > ?
    `).bind(email, purpose, now - 3600).first();

    if ((countResult?.total || 0) >= MAX_SEND_PER_HOUR) {
      return json({
        success: false,
        message: "该邮箱发送次数已达到上限，请稍后再试",
      }, 429);
    }

    // 注册时检查邮箱是否已被使用
    if (purpose === "register") {
      const existing = await env.DB.prepare(`
        SELECT id
        FROM users
        WHERE username_key = ?
        LIMIT 1
      `).bind(email).first();

      if (existing) {
        return json({
          success: false,
          message: "该邮箱已经注册",
        }, 409);
      }
    }

    const code = randomCode();
    const codeHash = await hashCode(
      email,
      code,
      env.AUTH_JWT_SECRET
    );

    const id = crypto.randomUUID();
    const expiresAt = now + CODE_EXPIRES;

    // 先保存验证码
    await env.DB.prepare(`
      INSERT INTO email_verification_codes (
        id,
        email,
        email_key,
        code_hash,
        purpose,
        expires_at,
        attempts,
        used_at,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?)
    `).bind(
      id,
      email,
      email,
      codeHash,
      purpose,
      expiresAt,
      now
    ).run();

    // 发送邮件
    try {
      await sendCloudMail(env, {
        to: email,
        subject: "凉宫数据邮箱验证码",
        text: `您的验证码是：${code}，5 分钟内有效，请勿向他人透露。`,
        html: `
          <div style="max-width:560px;margin:30px auto;padding:28px;font-family:Arial,sans-serif;color:#333;border:1px solid #eee;border-radius:12px">
            <h2 style="color:#2563eb">凉宫数据</h2>
            <p>您好，您正在进行邮箱验证。</p>
            <div style="margin:24px 0;padding:20px;background:#f5f7fb;border-radius:10px;text-align:center">
              <div style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#2563eb">${code}</div>
            </div>
            <p>验证码有效期为 5 分钟。</p>
            <p style="color:#999;font-size:12px">如果这不是您本人的操作，请忽略此邮件。</p>
          </div>
        `,
      });
    } catch (error) {
      console.error("验证码邮件发送失败", error);

      await env.DB.prepare(`
        DELETE FROM email_verification_codes
        WHERE id = ?
      `).bind(id).run();

      return json({
        success: false,
        message: "验证码邮件发送失败，请稍后重试",
      }, 502);
    }

    return json({
      success: true,
      message: "验证码已发送，请检查邮箱",
      expiresIn: CODE_EXPIRES,
      cooldown: SEND_COOLDOWN,
    });

  } catch (error) {
    console.error("验证码接口异常", error);

    return json({
      success: false,
      message: "验证码服务暂时不可用",
    }, 500);
  }
}