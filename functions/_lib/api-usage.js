
/**
 * 凉宫数据 API 请求记录与用量统计
 *
 * 功能：
 * 1. 保存每次 API 请求日志
 * 2. 自动统计每日请求次数
 * 3. 统计成功与失败次数
 * 4. 统计输入、输出及总 Token
 * 5. 统计累计响应时间
 *
 * 使用 D1 batch 批量写入。
 */

function getStatDate() {
  return new Date().toISOString().slice(0, 10);
}

function safeNumber(value, fallback = 0) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 0) {
    return fallback;
  }

  return number;
}

function safeString(value, maxLength = 500) {
  return String(value ?? "").slice(0, maxLength);
}

/**
 * 记录 API 请求并更新每日统计
 *
 * 参数：
 * {
 *   requestId,
 *   userId,
 *   apiKeyId,
 *   endpoint,
 *   modelId,
 *   provider,
 *   statusCode,
 *   inputTokens,
 *   outputTokens,
 *   totalTokens,
 *   latencyMs,
 *   errorMessage
 * }
 */
export async function recordApiRequest(env, params = {}) {
  if (!env.DB) {
    return {
      success: false,
      error: "数据库服务不可用"
    };
  }

  const {
    userId,
    apiKeyId = null
  } = params;

  if (!userId) {
    return {
      success: false,
      error: "缺少用户 ID"
    };
  }

  const requestId = safeString(
    params.requestId || crypto.randomUUID(),
    128
  );

  const endpoint = safeString(
    params.endpoint || "/v1/chat/completions",
    255
  );

  const modelId = safeString(
    params.modelId,
    255
  );

  const provider = safeString(
    params.provider,
    100
  );

  const statusCode = safeNumber(
    params.statusCode
  );

  const inputTokens = safeNumber(
    params.inputTokens
  );

  const outputTokens = safeNumber(
    params.outputTokens
  );

  const totalTokens = safeNumber(
    params.totalTokens,
    inputTokens + outputTokens
  );

  const latencyMs = safeNumber(
    params.latencyMs
  );

  const errorMessage = safeString(
    params.errorMessage,
    1000
  );

  const now = Math.floor(Date.now() / 1000);
  const statDate = getStatDate();

  const isSuccess =
    statusCode >= 200 && statusCode < 300;

  try {
    const logStatement = env.DB.prepare(`
      INSERT INTO api_request_logs (
        id,
        request_id,
        user_id,
        api_key_id,
        endpoint,
        model_id,
        provider,
        status_code,
        input_tokens,
        output_tokens,
        total_tokens,
        latency_ms,
        error_message,
        created_at
      )
      VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `).bind(
      crypto.randomUUID(),
      requestId,
      userId,
      apiKeyId,
      endpoint,
      modelId,
      provider,
      statusCode,
      inputTokens,
      outputTokens,
      totalTokens,
      latencyMs,
      errorMessage,
      now
    );

    const statisticsStatement = env.DB.prepare(`
      INSERT INTO api_usage_daily (
        user_id,
        stat_date,
        request_count,
        success_count,
        error_count,
        input_tokens,
        output_tokens,
        total_tokens,
        total_latency_ms,
        updated_at
      )
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)

      ON CONFLICT(user_id, stat_date)
      DO UPDATE SET
        request_count =
          api_usage_daily.request_count + 1,

        success_count =
          api_usage_daily.success_count + excluded.success_count,

        error_count =
          api_usage_daily.error_count + excluded.error_count,

        input_tokens =
          api_usage_daily.input_tokens + excluded.input_tokens,

        output_tokens =
          api_usage_daily.output_tokens + excluded.output_tokens,

        total_tokens =
          api_usage_daily.total_tokens + excluded.total_tokens,

        total_latency_ms =
          api_usage_daily.total_latency_ms + excluded.total_latency_ms,

        updated_at = excluded.updated_at
    `).bind(
      userId,
      statDate,
      isSuccess ? 1 : 0,
      isSuccess ? 0 : 1,
      inputTokens,
      outputTokens,
      totalTokens,
      latencyMs,
      now
    );

    // 批量写入日志和每日统计
    await env.DB.batch([
      logStatement,
      statisticsStatement
    ]);

    return {
      success: true,
      requestId,
      statDate,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens,
        latencyMs
      }
    };

  } catch (error) {
    console.error(
      "API usage recording error:",
      error
    );

    return {
      success: false,
      error: "API 请求记录失败",
      requestId
    };
  }
}
