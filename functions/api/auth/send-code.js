import { sendCloudMail } from "../../_lib/cloudmail.js";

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
  const data = new TextEncoder().encode(`${email}:${code}:${secret}`);
  const digest = await crypto.subtle.digest("SHA-256", data);

  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.AUTH_JWT_SECRET) {
    return json({ success: false, message: "服务配置不完整" }, 500);
  }

  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ success: false, message: "请求来源不合法" }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ success: false, message: "请求数据格式错误" }, 400);
  }

  const email = typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";

  if (body.purpose !== "register") {
    return json({ success: false, message: "目前仅支持注册邮箱验证" }, 400);
  }

  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ success: false, message: "请输入正确的邮箱地址" }, 400);
  }

  try {
    const now = Math.floor(Date.now() / 1000);

    // 检查邮箱是否已经绑定账号
    const existing = await env.DB.prepare(`
      SELECT id FROM users
      WHERE email_key = ?
      LIMIT 1
    `).bind(email).first();

    if (existing) {
      return json({ success: false, message: "该邮箱已经注册" }, 409);
    }

    // 检查 60 秒发送冷却
    const recent = await env.DB.prepare(`
      SELECT created_at
      FROM email_verification_codes
      WHERE email_key = ? AND purpose = 'register'
      ORDER BY created_at DESC
      LIMIT 1
    `).bind(email).first();

    if (recent && now - recent.created_at < SEND_COOLDOWN) {
      return json({
        success: false,
        message: "请求过于频繁，请稍后再试",
        retryAfter: SEND_COOLDOWN - (now - recent.created_at),
      }, 429);
    }

    // 每个邮箱每小时最多发送 5 次
    const countResult = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM email_verification_codes
      WHERE email_key = ?
        AND purpose = 'register'
        AND created_at > ?
    `).bind(email, now - 3600).first();

    if ((countResult?.total || 0) >= MAX_SEND_PER_HOUR) {
      return json({
        success: false,
        message: "该邮箱发送次数已达到上限，请稍后再试",
      }, 429);
    }

    const code = randomCode();
    const codeHash = await hashCode(email, code, env.AUTH_JWT_SECRET);
    const id = crypto.randomUUID();
    const expiresAt = now + CODE_EXPIRES;

    // 先记录发送尝试，发送失败也保留记录以防止绕过频率限制
    await env.DB.prepare(`
      INSERT INTO email_verification_codes (
        id, email, email_key, code_hash, purpose,
        expires_at, attempts, used_at, verified_at,
        used_by, created_at
      )
      VALUES (?, ?, ?, ?, 'register', ?, 0, NULL, NULL, NULL, ?)
    `).bind(
      id,
      email,
      email,
      codeHash,
      expiresAt,
      now
    ).run();

    try {
      await sendCloudMail(env, {
        to: email,
        subject: "凉宫数据邮箱验证码",
        text: `您好！您的凉宫数据注册验证码是：${code}。验证码 5 分钟内有效，请勿向他人透露。`,
        html: `
          <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:28px;color:#263247">
            <h2 style="margin-bottom:20px">凉宫数据 AI</h2>
            <p>您好，您正在注册凉宫数据账号。</p>
            <p>您的邮箱验证码是：</p>
            <div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:18px;background:#f2f5fb;border-radius:8px;text-align:center;color:#356de5">
              ${code}
            </div>
            <p>验证码有效期为 5 分钟，请勿向他人透露。</p>
            <p style="font-size:12px;color:#8994a5">如果这不是您本人的操作，请忽略此邮件。</p>
            <hr style="border:0;border-top:1px solid #eee;margin-top:25px" />
            <p style="font-size:12px;color:#8994a5">凉宫数据 · AI Platform</p>
          </div>
        `,
      });
    } catch (error) {
      console.error("验证码邮件发送失败", error);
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
    console.error("验证码发送接口异常", error);
    return json({ success: false, message: "验证码服务暂时不可用" }, 500);
  }
}