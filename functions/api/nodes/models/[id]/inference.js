
import { getAuthenticatedUser } from "../../../../_lib/auth.js";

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

const ADAPTERS = [
  "unconfigured",
  "openai-compatible",
  "ollama",
  "custom-http",
];

const AUTH_TYPES = ["none", "bearer", "custom-header"];

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function encryptSecret(secret, env) {
  const masterKey = env.NODE_INFERENCE_CONFIG_KEY;

  if (!masterKey || masterKey.length < 32) {
    throw new Error("NODE_INFERENCE_CONFIG_KEY 未配置或长度不足");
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
    ["encrypt"]
  );

  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(secret)
  );

  return `v1.${encodeBase64Url(iv)}.${encodeBase64Url(
    new Uint8Array(encrypted)
  )}`;
}

function validateEndpoint(value) {
  if (!value) return null;

  if (typeof value !== "string" || value.length > 2048) {
    throw new Error("推理服务地址格式无效");
  }

  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error("推理服务地址不是有效 URL");
  }

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error("推理服务地址必须是 HTTPS 基础地址，不得包含账号、密码、路径、查询参数或片段");
  }

  const host = url.hostname.toLowerCase();

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80:")
  ) {
    throw new Error("不允许使用本地或私有网络地址作为推理入口");
  }

  return url.origin;
}

function validateApiPath(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.length > 200 ||
    value.includes("?") ||
    value.includes("#") ||
    value.includes("\\")
  ) {
    throw new Error("API 路径格式无效");
  }

  return value;
}

async function getOwnedModel(env, userId, modelId) {
  return env.DB.prepare(`
    SELECT
      m.id,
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
      m.inference_config_updated_at
    FROM node_model_instances m
    INNER JOIN ai_nodes n ON n.id = m.node_id
    WHERE
      m.id = ?
      AND m.owner_id = ?
      AND n.owner_id = ?
      AND n.deleted_at IS NULL
    LIMIT 1
  `).bind(modelId, userId, userId).first();
}

function publicConfig(record) {
  return {
    id: record.id,
    nodeId: record.node_id,
    modelId: record.model_id,
    modelName: record.model_name,
    status: record.status,
    adapterType: record.adapter_type,
    endpointUrl: record.endpoint_url,
    apiPath: record.api_path,
    upstreamModelName: record.upstream_model_name,
    authType: record.auth_type,
    authHeaderName: record.auth_header_name,
    hasAuthSecret: Boolean(record.auth_secret_ciphertext),
    requestTimeoutMs: record.request_timeout_ms,
    inferenceEnabled: record.inference_enabled === 1,
    updatedAt: record.inference_config_updated_at,
  };
}

export async function onRequestGet({ request, env, params }) {
  try {
    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({ success: false, message: auth.error }, auth.status);
    }

    const record = await getOwnedModel(
      env,
      auth.user.id,
      params.id
    );

    if (!record) {
      return json({
        success: false,
        message: "模型实例不存在或无权管理",
      }, 404);
    }

    return json({
      success: true,
      message: "推理配置获取成功",
      data: publicConfig(record),
    });
  } catch (error) {
    console.error("Get inference config error:", error);

    return json({
      success: false,
      message: "获取推理配置失败",
    }, 500);
  }
}

export async function onRequestPut({ request, env, params }) {
  try {
    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({ success: false, message: auth.error }, auth.status);
    }

    const current = await getOwnedModel(
      env,
      auth.user.id,
      params.id
    );

    if (!current) {
      return json({
        success: false,
        message: "模型实例不存在或无权管理",
      }, 404);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        success: false,
        message: "请求 JSON 格式错误",
      }, 400);
    }

    const adapterType = body.adapterType ?? current.adapter_type;
    const authType = body.authType ?? current.auth_type;

    if (!ADAPTERS.includes(adapterType)) {
      return json({
        success: false,
        message: "不支持的适配类型",
      }, 400);
    }

    if (!AUTH_TYPES.includes(authType)) {
      return json({
        success: false,
        message: "不支持的认证类型",
      }, 400);
    }

    const endpointInput = body.endpointUrl === undefined
      ? current.endpoint_url
      : body.endpointUrl;

    const endpointUrl = validateEndpoint(endpointInput);

    const defaultPath = adapterType === "ollama"
      ? "/api/chat"
      : "/v1/chat/completions";

    const apiPath = body.apiPath === undefined
      ? (current.adapter_type === adapterType
          ? current.api_path
          : defaultPath)
      : validateApiPath(body.apiPath);

    const upstreamModelName =
      body.upstreamModelName === undefined
        ? current.upstream_model_name
        : (
            typeof body.upstreamModelName === "string"
              ? body.upstreamModelName.trim()
              : ""
          );

    if (
      upstreamModelName &&
      upstreamModelName.length > 200
    ) {
      return json({
        success: false,
        message: "上游模型名称不能超过 200 个字符",
      }, 400);
    }

    const authHeaderName = body.authHeaderName === undefined
      ? current.auth_header_name
      : body.authHeaderName;

    if (
      typeof authHeaderName !== "string" ||
      !/^[A-Za-z0-9-]{1,64}$/.test(authHeaderName)
    ) {
      return json({
        success: false,
        message: "认证请求头名称无效",
      }, 400);
    }

    const requestTimeoutMs = body.requestTimeoutMs === undefined
      ? current.request_timeout_ms
      : Number(body.requestTimeoutMs);

    if (
      !Number.isInteger(requestTimeoutMs) ||
      requestTimeoutMs < 1000 ||
      requestTimeoutMs > 180000
    ) {
      return json({
        success: false,
        message: "请求超时时间必须在 1000 到 180000 毫秒之间",
      }, 400);
    }

    const inferenceEnabled = body.inferenceEnabled === undefined
      ? current.inference_enabled === 1
      : body.inferenceEnabled;

    if (typeof inferenceEnabled !== "boolean") {
      return json({
        success: false,
        message: "inferenceEnabled 必须是布尔值",
      }, 400);
    }

    if (
      inferenceEnabled &&
      (
        adapterType === "unconfigured" ||
        !endpointUrl ||
        !upstreamModelName
      )
    ) {
      return json({
        success: false,
        message: "启用推理前必须配置适配类型、推理地址和上游模型名称",
      }, 400);
    }

    const clearAuthSecret = body.clearAuthSecret === true;
    const newSecret = body.authSecret;

    if (
      newSecret !== undefined &&
      (
        typeof newSecret !== "string" ||
        newSecret.length > 4096
      )
    ) {
      return json({
        success: false,
        message: "认证密钥格式无效或长度超过限制",
      }, 400);
    }

    let encryptedSecret = current.auth_secret_ciphertext;

    if (authType === "none" || clearAuthSecret) {
      encryptedSecret = null;
    } else if (typeof newSecret === "string" && newSecret.length > 0) {
      encryptedSecret = await encryptSecret(newSecret, env);
    }

    if (
      authType !== "none" &&
      !encryptedSecret
    ) {
      return json({
        success: false,
        message: "当前认证方式需要配置认证密钥",
      }, 400);
    }

    const now = Math.floor(Date.now() / 1000);

    await env.DB.prepare(`
      UPDATE node_model_instances
      SET
        adapter_type = ?,
        endpoint_url = ?,
        api_path = ?,
        upstream_model_name = ?,
        auth_type = ?,
        auth_header_name = ?,
        auth_secret_ciphertext = ?,
        request_timeout_ms = ?,
        inference_enabled = ?,
        inference_config_updated_at = ?,
        updated_at = ?
      WHERE id = ? AND owner_id = ?
    `).bind(
      adapterType,
      endpointUrl,
      apiPath,
      upstreamModelName || null,
      authType,
      authHeaderName,
      encryptedSecret,
      requestTimeoutMs,
      inferenceEnabled ? 1 : 0,
      now,
      now,
      current.id,
      auth.user.id
    ).run();

    const updated = await getOwnedModel(
      env,
      auth.user.id,
      current.id
    );

    return json({
      success: true,
      message: "推理配置保存成功",
      data: publicConfig(updated),
    });
  } catch (error) {
    console.error("Update inference config error:", error);

    return json({
      success: false,
      message: error instanceof Error
        ? error.message
        : "保存推理配置失败",
    }, 500);
  }
}
