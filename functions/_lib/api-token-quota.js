
/**
 * 凉宫数据 API 每日 Token 额度管理
 *
 * 功能：
 * 1. 请求前预留 Token 额度
 * 2. 检查 API Key 每日额度
 * 3. 并发安全的额度预留
 * 4. 请求完成后结算实际 Token
 * 5. 请求失败后释放预留额度
 *
 * daily_token_limit = 0 表示不限制。
 * 日期统一使用 UTC。
 */

function getUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

function getUtcResetAfter() {
  const now = new Date();

  const tomorrow = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1
    )
  );

  return Math.max(
    1,
    Math.ceil((tomorrow.getTime() - now.getTime()) / 1000)
  );
}

function validTokenCount(value) {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 1000000000
  );
}

/**
 * 预留每日 Token 额度
 *
 * 参数：
 * {
 *   keyId: API Key ID,
 *   userId: 用户 ID,
 *   estimatedTokens: 预计需要的 Token 数
 * }
 *
 * 成功：
 * {
 *   success: true,
 *   reservationId: "...",
 *   reservedTokens: 1000
 * }
 *
 * 失败：
 * {
 *   success: false,
 *   error: "...",
 *   status: 429
 * }
 */
export async function reserveApiKeyTokens(
  env,
  {
    keyId,
    userId,
    estimatedTokens
  }
) {
  if (!env.DB) {
    return {
      success: false,
      error: "数据库服务暂时不可用",
      status: 503
    };
  }

  if (
    !keyId ||
    !userId ||
    !validTokenCount(estimatedTokens) ||
    estimatedTokens < 1
  ) {
    return {
      success: false,
      error: "Token 额度预留参数无效",
      status: 400
    };
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    const statDate = getUtcDate();
    const reservationId = crypto.randomUUID();

    /*
     * 使用单条 INSERT ... SELECT 实现原子预留。
     *
     * 已结算额度：actual_tokens
     * 未结算额度：reserved_tokens
     *
     * 同一个 API Key、同一天的额度统一计算。
     */
    const result = await env.DB.prepare(`
      INSERT INTO api_token_reservations (
        id,
        api_key_id,
        user_id,
        stat_date,
        reserved_tokens,
        actual_tokens,
        status,
        created_at,
        updated_at,
        settled_at
      )

      SELECT
        ?,
        k.id,
        k.user_id,
        ?,
        ?,
        0,
        'reserved',
        ?,
        ?,
        NULL

      FROM api_keys k

      WHERE
        k.id = ?
        AND k.user_id = ?
        AND k.status = 'active'

        AND (
          COALESCE(k.daily_token_limit, 0) <= 0

          OR

          (
            COALESCE(
              (
                SELECT SUM(
                  CASE
                    WHEN r.status = 'reserved'
                      THEN r.reserved_tokens

                    WHEN r.status = 'settled'
                      THEN r.actual_tokens

                    ELSE 0
                  END
                )

                FROM api_token_reservations r

                WHERE
                  r.api_key_id = k.id
                  AND r.stat_date = ?
              ),
              0
            ) + ?

          ) <= k.daily_token_limit
        )

      RETURNING id
    `).bind(
      reservationId,
      statDate,
      estimatedTokens,
      now,
      now,
      keyId,
      userId,
      statDate,
      estimatedTokens
    ).first();

    if (!result) {
      return {
        success: false,
        error: "每日 Token 额度不足，无法发起请求",
        status: 429,
        retryAfter: getUtcResetAfter()
      };
    }

    return {
      success: true,
      reservationId: result.id,
      reservedTokens: estimatedTokens,
      statDate
    };

  } catch (error) {
    console.error(
      "Token quota reservation error:",
      error
    );

    return {
      success: false,
      error: "Token 额度预留服务异常",
      status: 500
    };
  }
}

/**
 * 结算实际 Token 消耗
 *
 * 请求完成后调用。
 *
 * 参数：
 * reservationId：预留记录 ID
 * actualTokens：实际消耗 Token
 */
export async function settleApiKeyTokens(
  env,
  reservationId,
  actualTokens
) {
  if (!env.DB) {
    return {
      success: false,
      error: "数据库服务暂时不可用"
    };
  }

  if (
    !reservationId ||
    !validTokenCount(actualTokens)
  ) {
    return {
      success: false,
      error: "Token 结算参数无效"
    };
  }

  try {
    const now = Math.floor(Date.now() / 1000);

    const result = await env.DB.prepare(`
      UPDATE api_token_reservations

      SET
        actual_tokens = ?,
        reserved_tokens = 0,
        status = 'settled',
        updated_at = ?,
        settled_at = ?

      WHERE
        id = ?
        AND status = 'reserved'
    `).bind(
      actualTokens,
      now,
      now,
      reservationId
    ).run();

    if (!result.meta || result.meta.changes !== 1) {
      return {
        success: false,
        error: "预留记录不存在或已经处理"
      };
    }

    return {
      success: true,
      actualTokens
    };

  } catch (error) {
    console.error(
      "Token quota settlement error:",
      error
    );

    return {
      success: false,
      error: "Token 额度结算失败"
    };
  }
}

/**
 * 释放预留额度
 *
 * 请求失败、取消或未产生实际调用时使用。
 */
export async function releaseApiKeyTokens(
  env,
  reservationId
) {
  if (!env.DB) {
    return {
      success: false,
      error: "数据库服务暂时不可用"
    };
  }

  if (!reservationId) {
    return {
      success: false,
      error: "预留记录 ID 无效"
    };
  }

  try {
    const now = Math.floor(Date.now() / 1000);

    const result = await env.DB.prepare(`
      UPDATE api_token_reservations

      SET
        reserved_tokens = 0,
        status = 'released',
        updated_at = ?,
        settled_at = ?

      WHERE
        id = ?
        AND status = 'reserved'
    `).bind(
      now,
      now,
      reservationId
    ).run();

    if (!result.meta || result.meta.changes !== 1) {
      return {
        success: false,
        error: "预留记录不存在或已经处理"
      };
    }

    return {
      success: true
    };

  } catch (error) {
    console.error(
      "Token quota release error:",
      error
    );

    return {
      success: false,
      error: "Token 额度释放失败"
    };
  }
}
