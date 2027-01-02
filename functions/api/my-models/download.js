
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
    const fileName = String(body.fileName || "").trim();
    const downloadUrl = String(body.downloadUrl || "").trim();
    const fileSize = Math.max(0, Number(body.fileSize) || 0);

    if (
      !modelId ||
      !modelName ||
      !fileName ||
      !downloadUrl ||
      modelId.length > 300 ||
      modelName.length > 300 ||
      fileName.length > 500
    ) {
      return json({
        success: false,
        message: "模型或文件信息不完整"
      }, 400);
    }

    let parsedUrl;

    try {
      parsedUrl = new URL(downloadUrl);
    } catch {
      return json({
        success: false,
        message: "下载地址格式不正确"
      }, 400);
    }

    if (parsedUrl.protocol !== "https:") {
      return json({
        success: false,
        message: "仅允许 HTTPS 下载地址"
      }, 400);
    }

    const now = Math.floor(Date.now() / 1000);

    await env.DB.prepare(`
      INSERT INTO user_model_downloads (
        id,
        user_id,
        model_id,
        model_name,
        model_owner,
        model_repo,
        file_name,
        file_size,
        download_url,
        downloaded_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      auth.user.id,
      modelId,
      modelName,
      modelOwner,
      modelRepo,
      fileName,
      fileSize,
      downloadUrl,
      now
    ).run();

    return json({
      success: true,
      message: "下载记录已保存"
    }, 201);
  } catch (error) {
    console.error("记录模型下载失败：", error);

    return json({
      success: false,
      message: "保存下载记录失败"
    }, 500);
  }
}
