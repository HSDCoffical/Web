
import { getAuthenticatedUser } from "../../../_lib/auth.js";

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

// PATCH：停用或重新启用密钥
export async function onRequestPatch({
  request,
  env,
  params
}) {
  const auth = await getAuthenticatedUser(request, env);

  if (auth.error) {
    return json({
      success: false,
      message: auth.error,
    }, auth.status);
  }

  const id = typeof params?.id === "string"
    ? params.id.trim()
    : "";

  if (!id || id.length > 100) {
    return json({
      success: false,
      message: "密钥 ID 无效",
    }, 400);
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

  const status = body.status;

  if (!["active", "disabled"].includes(status)) {
    return json({
      success: false,
      message: "只允许设置为 active 或 disabled",
    }, 400);
  }

  try {
    const result = await env.DB.prepare(`
      UPDATE api_keys
      SET
        status = ?,
        updated_at = ?
      WHERE
        id = ?
        AND user_id = ?
        AND status != 'revoked'
    `)
      .bind(
        status,
        Math.floor(Date.now() / 1000),
        id,
        auth.user.id
      )
      .run();

    if (!result.meta || result.meta.changes !== 1) {
      return json({
        success: false,
        message: "密钥不存在、已撤销或无权操作",
      }, 404);
    }

    return json({
      success: true,
      message: status === "active"
        ? "API 密钥已启用"
        : "API 密钥已停用",
      data: { id, status },
    });
  } catch (error) {
    console.error("API key status error:", error);

    return json({
      success: false,
      message: "更新密钥状态失败",
    }, 500);
  }
}

// DELETE：永久撤销密钥
export async function onRequestDelete({
  request,
  env,
  params
}) {
  const auth = await getAuthenticatedUser(request, env);

  if (auth.error) {
    return json({
      success: false,
      message: auth.error,
    }, auth.status);
  }

  const id = typeof params?.id === "string"
    ? params.id.trim()
    : "";

  if (!id || id.length > 100) {
    return json({
      success: false,
      message: "密钥 ID 无效",
    }, 400);
  }

  try {
    const now = Math.floor(Date.now() / 1000);

    const result = await env.DB.prepare(`
      UPDATE api_keys
      SET
        status = 'revoked',
        revoked_at = ?,
        updated_at = ?
      WHERE
        id = ?
        AND user_id = ?
        AND status != 'revoked'
    `)
      .bind(now, now, id, auth.user.id)
      .run();

    if (!result.meta || result.meta.changes !== 1) {
      return json({
        success: false,
        message: "密钥不存在、已撤销或无权操作",
      }, 404);
    }

    return json({
      success: true,
      message: "API 密钥已永久撤销",
      data: {
        id,
        status: "revoked",
        revokedAt: now,
      },
    });
  } catch (error) {
    console.error("API key revoke error:", error);

    return json({
      success: false,
      message: "撤销 API 密钥失败",
    }, 500);
  }
}
