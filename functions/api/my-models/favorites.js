
import { getAuthenticatedUser } from "../../_lib/auth.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const origin = request.headers.get("Origin");

    if (origin && origin !== new URL(request.url).origin) {
      return json({
        success: false,
        message: "请求来源不合法"
      }, 403);
    }

    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({
        success: false,
        message: auth.error
      }, auth.status);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        success: false,
        message: "请求数据格式错误"
      }, 400);
    }

    const modelId = String(body.modelId || "").trim();
    const modelName = String(body.modelName || "").trim();
    const modelOwner = String(body.modelOwner || "").trim();
    const modelRepo = String(body.modelRepo || "").trim();
    const modelUrl = String(body.modelUrl || "").trim();

    if (!modelId || !modelName || modelId.length > 300) {
      return json({
        success: false,
        message: "模型信息不完整"
      }, 400);
    }

    if (modelUrl) {
      try {
        if (new URL(modelUrl).protocol !== "https:") {
          throw new Error("invalid protocol");
        }
      } catch {
        return json({
          success: false,
          message: "模型主页地址不合法"
        }, 400);
      }
    }

    await env.DB.prepare(`
      INSERT OR IGNORE INTO user_model_favorites (
        id,
        user_id,
        model_id,
        model_name,
        model_owner,
        model_repo,
        model_url,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      auth.user.id,
      modelId,
      modelName,
      modelOwner,
      modelRepo,
      modelUrl,
      Math.floor(Date.now() / 1000)
    ).run();

    return json({
      success: true,
      message: "模型已收藏"
    });
  } catch (error) {
    console.error("收藏模型失败：", error);

    return json({
      success: false,
      message: "收藏模型失败"
    }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const origin = request.headers.get("Origin");

    if (origin && origin !== new URL(request.url).origin) {
      return json({
        success: false,
        message: "请求来源不合法"
      }, 403);
    }

    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({
        success: false,
        message: auth.error
      }, auth.status);
    }

    const url = new URL(request.url);
    const modelId = url.searchParams.get("modelId")?.trim();

    if (!modelId) {
      return json({
        success: false,
        message: "缺少模型 ID"
      }, 400);
    }

    await env.DB.prepare(`
      DELETE FROM user_model_favorites
      WHERE user_id = ? AND model_id = ?
    `).bind(
      auth.user.id,
      modelId
    ).run();

    return json({
      success: true,
      message: "已取消收藏"
    });
  } catch (error) {
    console.error("取消收藏失败：", error);

    return json({
      success: false,
      message: "取消收藏失败"
    }, 500);
  }
}
