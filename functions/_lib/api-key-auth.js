/**
 * 凉宫数据 API Key 鉴权模块
 *
 * 功能：
 * 1. Bearer API Key 认证
 * 2. SHA-256 密钥校验
 * 3. 检查密钥状态和有效期
 * 4. 检查所属账号状态
 * 5. RPM 每分钟请求限流
 * 6. 更新密钥最后使用时间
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
 * API Key RPM 限流
 *
 * 使用 D1 原子 UPSERT。
 * 每分钟为一个固定窗口。
 */
async function checkApiKeyRateLimit(env, keyId, rpmLimit) {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / 60) * 60;

  const limit = Math.max(
    1,
    Math.min(600, Number(rpmLimit) || 60)
  );

  const result = await env.DB.prepare(`
    INSERT INTO api_rate_limits (
      api_key_id,
      window_start,
      request_count,
      updated_at
    )
    VALUES (?, ?, 1, ?)

    ON CONFLICT(api_key_id, window_start)
    DO UPDATE SET
      request_count = api_rate_limits.request_count + 1,
      updated_at = excluded.updated_at

    WHERE api_rate_limits.request_count < ?

    RETURNING request_count
  `)
    .bind(
      keyId,
      windowStart,
      now,
      limit
    )
    .first();

  if (!result) {
    return {
      allowed: false,
      retryAfter: Math.max(
        1,
        windowStart + 60 - now
      ),
      limit,
    };
  }

  return {
    allowed: true,
    limit,
    remaining: Math.max(
      0,
      limit - Number(result.request_count)
    ),
    resetAt: windowStart + 60,
  };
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
 *   error: "...",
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

  const authorization =
    request.headers.get("Authorization") || "";

  const match = authorization.match(
    /^Bearer\s+(lg_sk_[A-Za-z0-9_-]+)$/i
  );

  if (!match) {
    return {
      error: "缺少有效的 API Key，请使用 Bearer 认证",
      status: 401,
    };
  }

  const apiKey = match[1];

  // 32 字节随机数经过 Base64URL 编码后为 43 位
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

    // 密钥不存在
    if (!record) {
      return {
        error: "API Key 不存在或无效",
        status: 401,
      };
    }

    // 已撤销
    if (record.status === "revoked") {
      return {
        error: "API Key 已被撤销",
        status: 401,
      };
    }

    // 已停用
    if (record.status === "disabled") {
      return {
        error: "API Key 已停用",
        status: 403,
      };
    }

    // 其他异常状态
    if (record.status !== "active") {
      return {
        error: "API Key 状态异常",
        status: 401,
      };
    }

    // 检查有效期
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

    // 检查所属账号
    if (record.user_status !== "active") {
      return {
        error: "所属账号不存在或已停用",
        status: 403,
      };
    }

    // 解析权限
    let permissions = [];

    try {
      const parsed = JSON.parse(
        record.permissions_json || "[]"
      );

      if (Array.isArray(parsed)) {
        permissions = parsed;
      }
    } catch {
      return {
        error: "API Key 权限配置异常",
        status: 500,
      };
    }

    // 检查 RPM 限流
    const rateLimit = await checkApiKeyRateLimit(
      env,
      record.id,
      record.rpm_limit
    );

    if (!rateLimit.allowed) {
      return {
        error: "API 请求过于频繁，已达到每分钟请求限制",
        status: 429,
        retryAfter: rateLimit.retryAfter,
        rateLimit: {
          limit: rateLimit.limit,
          remaining: 0,
          resetAt: rateLimit.resetAt,
        },
      };
    }

    // 更新最后使用时间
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
        dailyTokenLimit: Number(
          record.daily_token_limit || 0
        ),
        expiresAt: record.expires_at,
        rateLimit: {
          limit: rateLimit.limit,
          remaining: rateLimit.remaining,
          resetAt: rateLimit.resetAt,
        },
      },

      user: {
        id: record.user_id,
        username: record.username,
      },
    };

  } catch (error) {
    console.error(
      "API Key authentication error:",
      error
    );

    return {
      error: "API Key 鉴权服务异常",
      status: 500,
    };
  }
}