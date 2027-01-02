import { getAuthenticatedUser } from "../../_lib/auth.js";

const json = (data, status = 200) => new Response(
  JSON.stringify(data),
  {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  }
);

// 生成安全随机 API 密钥
function randomApiKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));

  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  const encoded = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  return `lg_sk_${encoded}`;
}

// SHA-256 哈希
async function hashApiKey(key) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key)
  );

  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

// GET：获取当前用户的 API 密钥列表
export async function onRequestGet({ request, env }) {
  const auth = await getAuthenticatedUser(request, env);

  if (auth.error) {
    return json({
      success: false,
      message: auth.error,
    }, auth.status);
  }

  try {
    const result = await env.DB.prepare(`
      SELECT
        id,
        name,
        key_prefix,
        key_last4,
        status,
        permissions_json,
        rpm_limit,
        daily_token_limit,
        expires_at,
        last_used_at,
        created_at,
        updated_at,
        revoked_at
      FROM api_keys
      WHERE user_id = ?
      ORDER BY created_at DESC
    `)
      .bind(auth.user.id)
      .all();

    return json({
      success: true,
      data: {
        keys: result.results || [],
        total: (result.results || []).length,
      },
    });
  } catch (error) {
    console.error("API key list error:", error);

    return json({
      success: false,
      message: "获取 API 密钥列表失败",
    }, 500);
  }
}

// POST：创建 API 密钥
export async function onRequestPost({ request, env }) {
  const auth = await getAuthenticatedUser(request, env);

  if (auth.error) {
    return json({
      success: false,
      message: auth.error,
    }, auth.status);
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

  const name = typeof body.name === "string"
    ? body.name.trim()
    : "";

  const rpmLimit = Number(body.rpmLimit ?? 60);
  const dailyTokenLimit = Number(body.dailyTokenLimit ?? 0);

  if (!name || name.length > 50) {
    return json({
      success: false,
      message: "密钥名称不能为空，且不能超过 50 个字符",
    }, 400);
  }

  if (
    !Number.isInteger(rpmLimit) ||
    rpmLimit < 1 ||
    rpmLimit > 600
  ) {
    return json({
      success: false,
      message: "每分钟请求限制必须为 1 到 600",
    }, 400);
  }

  if (
    !Number.isInteger(dailyTokenLimit) ||
    dailyTokenLimit < 0 ||
    dailyTokenLimit > 100000000
  ) {
    return json({
      success: false,
      message: "每日 Token 限制无效",
    }, 400);
  }

  try {
    // 每个账号最多 20 个未撤销密钥
    const count = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM api_keys
      WHERE user_id = ?
        AND status != 'revoked'
    `)
      .bind(auth.user.id)
      .first();

    if (Number(count?.total || 0) >= 20) {
      return json({
        success: false,
        message: "每个账号最多创建 20 个未撤销的 API 密钥",
      }, 400);
    }

    const key = randomApiKey();
    const keyHash = await hashApiKey(key);
    const id = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);

    const keyPrefix = key.slice(0, 12);
    const keyLast4 = key.slice(-4);

    await env.DB.prepare(`
      INSERT INTO api_keys (
        id,
        user_id,
        name,
        key_prefix,
        key_hash,
        key_last4,
        status,
        permissions_json,
        rpm_limit,
        daily_token_limit,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 'active', '[]', ?, ?, ?, ?)
    `)
      .bind(
        id,
        auth.user.id,
        name,
        keyPrefix,
        keyHash,
        keyLast4,
        rpmLimit,
        dailyTokenLimit,
        now,
        now
      )
      .run();

    return json({
      success: true,
      message: "API 密钥创建成功，请立即保存完整密钥",
      data: {
        id,
        name,
        key,
        keyPrefix,
        keyLast4,
        status: "active",
        rpmLimit,
        dailyTokenLimit,
        createdAt: now,
      },
    }, 201);

  } catch (error) {
    console.error("API key create error:", error);

    return json({
      success: false,
      message: "创建 API 密钥失败",
    }, 500);
  }
}