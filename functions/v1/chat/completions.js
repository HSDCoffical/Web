
/**
 * 凉宫数据统一 API 网关
 *
 * POST /v1/chat/completions
 *
 * 支持：
 * - OpenAI-compatible
 * - Ollama
 * - Bearer API Key
 * - RPM 限流
 * - 每日 Token 额度
 * - 请求日志
 *
 * 当前版本：非流式请求
 */

import { authenticateApiKey } from "../../../_lib/api-key-auth.js";

import {
  reserveApiKeyTokens,
  settleApiKeyTokens,
  releaseApiKeyTokens,
} from "../../../_lib/api-token-quota.js";

import {
  recordApiRequest,
} from "../../../_lib/api-usage.js";

const ONLINE_THRESHOLD = 90;
const MAX_BODY_SIZE = 1024 * 1024;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function errorResponse(message, type, code) {
  return {
    error: {
      message,
      type,
      code,
    },
  };
}

function safeNumber(value, fallback, min, max) {
  const number = Number(value);

  if (!Number.isInteger(number)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, number));
}

function estimateTokens(messages, maxTokens) {
  const content = messages.map(message => {
    if (typeof message.content === "string") {
      return message.content;
    }

    return JSON.stringify(message.content ?? "");
  }).join(" ");

  // 粗略估算，实际使用量以模型返回为准
  const estimatedInput = Math.ceil(content.length / 2);

  return Math.max(
    1,
    estimatedInput + maxTokens
  );
}

function decodeBase64Url(value) {
  const normalized = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = normalized +
    "=".repeat((4 - normalized.length % 4) % 4);

  const binary = atob(padded);

  return Uint8Array.from(
    binary,
    char => char.charCodeAt(0)
  );
}

/**
 * 解密推理配置中的 AES-GCM 密钥
 * 与 inference.js 中的 encryptSecret 对应
 */
async function decryptSecret(ciphertext, env) {
  if (!ciphertext) {
    return "";
  }

  const parts = ciphertext.split(".");

  if (
    parts.length !== 3 ||
    parts[0] !== "v1"
  ) {
    throw new Error("上游认证密钥格式无效");
  }

  const masterKey = env.NODE_INFERENCE_CONFIG_KEY;

  if (!masterKey || masterKey.length < 32) {
    throw new Error("推理配置加密密钥未配置");
  }

  const keyBytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(masterKey)
  );

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  const iv = decodeBase64Url(parts[1]);
  const encrypted = decodeBase64Url(parts[2]);

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    encrypted
  );

  return new TextDecoder().decode(decrypted);
}

function validateMessages(messages) {
  if (
    !Array.isArray(messages) ||
    messages.length < 1 ||
    messages.length > 100
  ) {
    return false;
  }

  return messages.every(message => {
    if (
      !message ||
      typeof message !== "object" ||
      Array.isArray(message)
    ) {
      return false;
    }

    if (
      typeof message.role !== "string" ||
      !["system", "user", "assistant", "tool"].includes(message.role)
    ) {
      return false;
    }

    return (
      typeof message.content === "string" ||
      Array.isArray(message.content)
    );
  });
}

function buildOllamaMessages(messages) {
  return messages.map(message => ({
    role: message.role,
    content: typeof message.content === "string"
      ? message.content
      : JSON.stringify(message.content),
  }));
}

function extractOllamaUsage(data) {
  const input = Number(data.prompt_eval_count || 0);
  const output = Number(data.eval_count || 0);

  return {
    prompt_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
  };
}

async function logRequest(env, params) {
  try {
    await recordApiRequest(env, params);
  } catch (error) {
    console.error("[Gateway] Usage logging failed:", error);
  }
}

export async function onRequestPost({ request, env }) {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();

  let auth;
  let reservationId = null;
  let userId = null;
  let apiKeyId = null;
  let modelId = "";
  let provider = "";
  let reservationSettled = false;

  async function releaseReservation() {
    if (!reservationId || reservationSettled) {
      return;
    }

    reservationSettled = true;

    const result = await releaseApiKeyTokens(
      env,
      reservationId
    );

    if (!result.success) {
      console.error(
        "[Gateway] Token reservation release failed:",
        result.error
      );
    }
  }

  try {
    if (!env.DB) {
      return json(
        errorResponse(
          "数据库服务暂时不可用",
          "server_error",
          "database_unavailable"
        ),
        503
      );
    }

    // 1. API Key 鉴权
    auth = await authenticateApiKey(request, env);

    if (auth.error) {
      return json(
        errorResponse(
          auth.error,
          auth.status === 429
            ? "rate_limit_error"
            : "authentication_error",
          auth.status === 429
            ? "rate_limit_exceeded"
            : "invalid_api_key"
        ),
        auth.status,
        auth.retryAfter
          ? { "Retry-After": String(auth.retryAfter) }
          : {}
      );
    }

    userId = auth.user.id;
    apiKeyId = auth.key.id;

    // 2. 读取请求
    const contentLength = Number(
      request.headers.get("Content-Length") || 0
    );

    if (contentLength > MAX_BODY_SIZE) {
      return json(
        errorResponse(
          "请求内容不能超过 1 MB",
          "invalid_request_error",
          "request_too_large"
        ),
        413
      );
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json(
        errorResponse(
          "请求 JSON 格式错误",
          "invalid_request_error",
          "invalid_json"
        ),
        400
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      !validateMessages(body.messages)
    ) {
      return json(
        errorResponse(
          "messages 参数无效",
          "invalid_request_error",
          "invalid_messages"
        ),
        400
      );
    }

    if (body.stream === true) {
      return json(
        errorResponse(
          "当前版本暂不支持流式输出，请设置 stream=false",
          "invalid_request_error",
          "stream_not_supported"
        ),
        400
      );
    }

    if (
      typeof body.model !== "string" ||
      !body.model.trim() ||
      body.model.length > 160
    ) {
      return json(
        errorResponse(
          "必须提供有效的 model 参数",
          "invalid_request_error",
          "invalid_model"
        ),
        400
      );
    }

    modelId = body.model.trim();

    const maxTokens = safeNumber(
      body.max_tokens ?? body.max_completion_tokens,
      1024,
      1,
      32768
    );

    // 3. 检查模型权限
    const permissions = auth.key.permissions || [];

    if (
      permissions.length > 0 &&
      !permissions.includes("*") &&
      !permissions.includes(modelId)
    ) {
      return json(
        errorResponse(
          "当前 API Key 没有调用该模型的权限",
          "permission_error",
          "model_permission_denied"
        ),
        403
      );
    }

    // 4. 查询在线模型
    const now = Math.floor(Date.now() / 1000);

    const model = await env.DB.prepare(`
      SELECT
        m.id,
        m.owner_id,
        m.node_id,
        m.model_id,
        m.model_name,
        m.status,
        m.adapter_type,
        m.endpoint_url,
        m.api_path,
        m.upstream_model_name,
        m.auth_type,
        m.auth_header_name,
        m.auth_secret_ciphertext,
        m.request_timeout_ms,
        m.inference_enabled,

        n.name AS node_name,
        n.last_seen_at

      FROM node_model_instances m

      INNER JOIN ai_nodes n
        ON n.id = m.node_id

      WHERE
        m.owner_id = ?
        AND n.owner_id = ?
        AND m.model_id = ?

        AND m.status = 'running'
        AND m.inference_enabled = 1

        AND n.deleted_at IS NULL
        AND n.last_seen_at >= ?

      ORDER BY n.last_seen_at DESC

      LIMIT 1
    `)
      .bind(
        userId,
        userId,
        modelId,
        now - ONLINE_THRESHOLD
      )
      .first();

    if (!model) {
      await logRequest(env, {
        requestId,
        userId,
        apiKeyId,
        endpoint: "/v1/chat/completions",
        modelId,
        statusCode: 404,
        latencyMs: Date.now() - startedAt,
        errorMessage: "模型不存在或当前不可用",
      });

      return json(
        errorResponse(
          "模型不存在、节点离线或推理服务未启用",
          "model_not_found",
          "model_unavailable"
        ),
        404
      );
    }

    if (
      !["openai-compatible", "ollama"].includes(
        model.adapter_type
      )
    ) {
      return json(
        errorResponse(
          "当前版本暂不支持该模型适配类型",
          "server_error",
          "unsupported_adapter"
        ),
        501
      );
    }

    if (
      !model.endpoint_url ||
      !model.api_path ||
      !model.upstream_model_name
    ) {
      return json(
        errorResponse(
          "模型推理配置不完整",
          "server_error",
          "inference_config_incomplete"
        ),
        503
      );
    }

    provider = model.adapter_type;

    // 5. 预留每日 Token 额度
    const estimatedTokens = estimateTokens(
      body.messages,
      maxTokens
    );

    const reservation = await reserveApiKeyTokens(
      env,
      {
        keyId: apiKeyId,
        userId,
        estimatedTokens,
      }
    );

    if (!reservation.success) {
      return json(
        errorResponse(
          reservation.error,
          "rate_limit_error",
          "daily_token_limit_exceeded"
        ),
        reservation.status || 429,
        reservation.retryAfter
          ? { "Retry-After": String(reservation.retryAfter) }
          : {}
      );
    }

    reservationId = reservation.reservationId;

    // 6. 解密上游认证信息
    let secret = "";

    if (model.auth_type !== "none") {
      secret = await decryptSecret(
        model.auth_secret_ciphertext,
        env
      );
    }

    // 7. 构造上游请求
    const endpoint = model.endpoint_url.replace(/\/+$/, "");
    const apiPath = model.api_path.startsWith("/")
      ? model.api_path
      : `/${model.api_path}`;

    const upstreamUrl = endpoint + apiPath;

    const headers = {
      "Content-Type": "application/json",
      "Accept": "application/json",
    };

    if (model.auth_type === "bearer") {
      headers.Authorization = `Bearer ${secret}`;
    } else if (model.auth_type === "custom-header") {
      headers[model.auth_header_name] = secret;
    }

    let upstreamBody;

    if (model.adapter_type === "ollama") {
      upstreamBody = {
        model: model.upstream_model_name,
        messages: buildOllamaMessages(body.messages),
        stream: false,
        options: {
          num_predict: maxTokens,
        },
      };
    } else {
      upstreamBody = {
        ...body,
        model: model.upstream_model_name,
        stream: false,
        max_tokens: maxTokens,
      };

      delete upstreamBody.max_completion_tokens;
    }

    // 8. 调用真实推理服务
    const controller = new AbortController();

    const timeoutMs = Math.max(
      1000,
      Math.min(
        180000,
        Number(model.request_timeout_ms || 60000)
      )
    );

    const timeout = setTimeout(
      () => controller.abort(),
      timeoutMs
    );

    let upstreamResponse;

    try {
      upstreamResponse = await fetch(upstreamUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(upstreamBody),
        signal: controller.signal,
        redirect: "error",
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!upstreamResponse.ok) {
      const upstreamText = await upstreamResponse.text();

      console.error(
        "[Gateway] Upstream error:",
        upstreamResponse.status,
        upstreamText.slice(0, 1000)
      );

      await releaseReservation();

      await logRequest(env, {
        requestId,
        userId,
        apiKeyId,
        endpoint: "/v1/chat/completions",
        modelId,
        provider,
        statusCode: 502,
        latencyMs: Date.now() - startedAt,
        errorMessage: `上游服务返回 HTTP ${upstreamResponse.status}`,
      });

      return json(
        errorResponse(
          "上游模型服务调用失败",
          "upstream_error",
          "upstream_request_failed"
        ),
        502
      );
    }

    let upstreamData;

    try {
      upstreamData = await upstreamResponse.json();
    } catch {
      await releaseReservation();

      return json(
        errorResponse(
          "上游模型返回了无效 JSON",
          "upstream_error",
          "invalid_upstream_response"
        ),
        502
      );
    }

    // 9. 统一 OpenAI 响应格式
    let responseData;
    let usage;

    if (model.adapter_type === "ollama") {
      const input = String(
        upstreamData.message?.content || ""
      );

      usage = extractOllamaUsage(upstreamData);

      responseData = {
        id: `chatcmpl-${crypto.randomUUID()}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: modelId,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: input,
            },
            finish_reason: upstreamData.done
              ? "stop"
              : null,
          },
        ],
        usage,
      };
    } else {
      responseData = upstreamData;

      usage = upstreamData.usage || {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      };

      responseData.model = modelId;
    }

    const inputTokens = safeNumber(
      usage.prompt_tokens,
      0,
      0,
      1000000000
    );

    const outputTokens = safeNumber(
      usage.completion_tokens,
      0,
      0,
      1000000000
    );

    let totalTokens = safeNumber(
      usage.total_tokens,
      inputTokens + outputTokens,
      0,
      1000000000
    );

    // 上游没有提供 usage 时，使用保守估算
    if (totalTokens === 0) {
      totalTokens = estimatedTokens;
    }

    // 10. 结算 Token 额度
    const settlement = await settleApiKeyTokens(
      env,
      reservationId,
      totalTokens
    );

    reservationSettled = true;

    if (!settlement.success) {
      console.error(
        "[Gateway] Token settlement failed:",
        settlement.error
      );
    }

    // 11. 记录请求日志
    await logRequest(env, {
      requestId,
      userId,
      apiKeyId,
      endpoint: "/v1/chat/completions",
      modelId,
      provider,
      statusCode: 200,
      inputTokens,
      outputTokens,
      totalTokens,
      latencyMs: Date.now() - startedAt,
    });

    // 12. 返回 OpenAI 兼容结果
    return json(responseData, 200, {
      "X-Request-ID": requestId,
      "X-RateLimit-Limit": String(auth.key.rateLimit.limit),
      "X-RateLimit-Remaining": String(
        auth.key.rateLimit.remaining
      ),
    });

  } catch (error) {
    console.error(
      "[Gateway] Chat completion error:",
      error
    );

    await releaseReservation();

    if (userId) {
      await logRequest(env, {
        requestId,
        userId,
        apiKeyId,
        endpoint: "/v1/chat/completions",
        modelId,
        provider,
        statusCode: 502,
        latencyMs: Date.now() - startedAt,
        errorMessage: error.name === "AbortError"
          ? "上游推理服务请求超时"
          : "网关处理异常",
      });
    }

    return json(
      errorResponse(
        error.name === "AbortError"
          ? "上游模型服务请求超时"
          : "聊天补全服务暂时不可用",
        "server_error",
        error.name === "AbortError"
          ? "upstream_timeout"
          : "gateway_error"
      ),
      502
    );
  }
}
