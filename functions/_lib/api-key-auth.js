
/**
 * 凉宫数据 API Key 鉴权模块
 *
 * 用途：
 * 1. 读取 Authorization: Bearer lg_sk_xxx
 * 2. SHA-256 校验密钥
 * 3. 检查密钥状态和过期时间 
 * 4. 检查所属账号状态
 * 5. 更新密钥最后使用时间
 *
 * 不保存、不返回明文 API Key。
 */

async function hashApiKey(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );

  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 验证 API Key
 *
 * 成功：
 * {
 *   key: {...},
 *   user: {...}
 * }
 *
 * 失败：
 * {
 *   error: "错误信息",
 *   status: 401
 * }
 */
export async function authenticateApiKey(request, env) {
  if (!env.DB) {
    return {
      error: "数据库服务暂时不可用",
      status: 503,
    };
  }

  const authorization = request.headers.get("Authorization") || "";

  const match = authorization.match(/^Bearer\s+(lg_sk_[A-Za-z0-9_-]+)$/i);

  if (!match) {
    return {
      error: "缺少有效的 API Key，请使用 Bearer 认证",
      status: 401,
    };
  }

  const apiKey = match[1];

  // 当前密钥由 32 字节随机数生成，Base64URL 后为 43 位
  if (!/^lg_sk_[A-Za-z0-9_-]{43}$/.test(apiKey)) {
    return {
      error: "API Key 格式无效",
      status: 401,
    };
  }

  try {
    const keyHash = await hashApiKey(apiKey);
    const now = Math.floor(Date.now() / 1000);

    const record = await env.DB.prepare(`
      SELECT
        k.id,
        k.user_id,
        k.name,
        k.key_prefix,
        k.key_last4,
        k.status,
        k.permissions_json,
        k.rpm_limit,
        k.daily_token_limit,
        k.expires_at,
        k.last_used_at,
        u.username,
        u.status AS user_status
      FROM api_keys k
      INNER JOIN users u
        ON u.id = k.user_id
      WHERE k.key_hash = ?
      LIMIT 1
    `)
      .bind(keyHash)
      .first();

    if (!record) {
      return {
        error: "API Key 不存在或无效",
        status: 401,
      };
    }

    if (record.status === "revoked") {
      return {
        error: "API Key 已被撤销",
        status: 401,
      };
    }

    if (record.status === "disabled") {
      return {
        error: "API Key 已停用",
        status: 403,
      };
    }

    if (record.status !== "active") {
      return {
        error: "API Key 状态异常",
        status: 401,
      };
    }

    if (
      record.expires_at !== null &&
      record.expires_at !== undefined &&
      Number(record.expires_at) <= now
    ) {
      return {
        error: "API Key 已过期",
        status: 401,
      };
    }

    if (record.user_status !== "active") {
      return {
        error: "所属账号不存在或已停用",
        status: 403,
      };
    }

    let permissions = [];

    try {
      const parsed = JSON.parse(record.permissions_json || "[]");

      if (Array.isArray(parsed)) {
        permissions = parsed;
      }
    } catch {
      return {
        error: "API Key 权限配置异常",
        status: 500,
      };
    }

    // 仅在全部验证通过后更新最后使用时间
    await env.DB.prepare(`
      UPDATE api_keys
      SET last_used_at = ?
      WHERE id = ?
        AND status = 'active'
    `)
      .bind(now, record.id)
      .run();

    return {
      key: {
        id: record.id,
        userId: record.user_id,
        name: record.name,
        prefix: record.key_prefix,
        last4: record.key_last4,
        permissions,
        rpmLimit: Number(record.rpm_limit || 60),
        dailyTokenLimit: Number(record.daily_token_limit || 0),
        expiresAt: record.expires_at,
      },

      user: {
        id: record.user_id,
        username: record.username,
      },
    };

  } catch (error) {
    console.error("API Key authentication error:", error);

    return {
      error: "API Key 鉴权服务异常",
      status: 500,
    };
  }
}
