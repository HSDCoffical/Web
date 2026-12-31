import { sendCloudMail } from "../../_lib/cloudmail.js";

const encoder = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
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

function randomCode() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1000000).padStart(6, "0");
}

function randomId() {
  return crypto.randomUUID();
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashCode(email, code, secret) {
  const data = encoder.encode(`${secret}:${email}:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return toHex(digest);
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
        !env.CLOUDMAIL_EMAIL || !env.CLOUDMAIL_PASSWORD) {
      return json({ success: false, message: "服务器配置不完整" }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ success: false, message: "请求数据格式错误" }, 400);
    }

    const email = normalizeEmail(body.email);

    if (!validEmail(email)) {
      return json({ success: false, message: "请输入有效的邮箱地址" }, 400);
    }

    // 无论邮箱是否注册，都使用相同的成功提示，避免泄露账号信息。
    const genericResponse = {
      success: true,
      message: "如果该邮箱已注册且可用，验证码将发送到邮箱",
      expiresIn: 300,
      cooldown: 60,
    };

    const user = await env.DB.prepare(`
      SELECT id, email
      FROM users
      WHERE email_key = ?
        AND status = 'active'
      LIMIT 1
    `).bind(email).first();

    if (!user) {
      return json(genericResponse);
    }

    const now = Math.floor(Date.now() / 1000);

    // 60 秒冷却。
    const latest = await env.DB.prepare(`
      SELECT created_at
      FROM password_reset_codes
      WHERE email_key = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).bind(email).first();

    if (latest && now - latest.created_at < 60) {
      return json({
        success: false,
        message: "请求过于频繁，请 60 秒后再试",
        cooldown: 60 - (now - latest.created_at),
      }, 429);
    }

    // 每个邮箱每小时最多发送 5 次。
    const hourly = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM password_reset_codes
      WHERE email_key = ?
        AND created_at > ?
    `).bind(email, now - 3600).first();

    if ((hourly?.total || 0) >= 5) {
      return json({
        success: false,
        message: "该邮箱一小时内请求次数过多，请稍后再试",
      }, 429);
    }

    const code = randomCode();
    const codeHash = await hashCode(email, code, env.AUTH_JWT_SECRET);
    const id = randomId();
    const expiresAt = now + 300;

    await env.DB.prepare(`
      INSERT INTO password_reset_codes (
        id, user_id, email, email_key, code_hash,
        expires_at, attempts, verified_at, used_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?)
    `).bind(
      id,
      user.id,
      user.email,
      email,
      codeHash,
      expiresAt,
      now
    ).run();

    const result = await sendCloudMail(env, {
      to: user.email,
      subject: "凉宫数据 - 密码重置验证码",
      text: `你的密码重置验证码是：${code}。验证码 5 分钟内有效，请勿向他人透露。`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.8;color:#222">
          <h2>凉宫数据账号密码重置</h2>
          <p>你正在申请重置账号密码。</p>
          <p>你的验证码是：</p>
          <div style="font-size:30px;font-weight:bold;letter-spacing:8px">
            ${code}
          </div>
          <p>验证码有效期为 5 分钟，最多尝试 5 次。</p>
          <p>如果不是你本人操作，请忽略此邮件。</p>
        </div>
      `,
    });

    if (!result?.success) {
      console.error("密码重置邮件发送失败");
      return json({
        success: false,
        message: "邮件发送失败，请稍后重试",
      }, 502);
    }

    return json(genericResponse);
  } catch (error) {
    console.error("send-reset-code error:", error?.message || error);
    return json({
      success: false,
      message: "服务器暂时无法处理请求",
    }, 500);
  }
}