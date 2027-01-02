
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

export async function onRequestGet({ request, env }) {
  try {
    const auth = await getAuthenticatedUser(request, env);

    if (auth.error) {
      return json({
        success: false,
        message: auth.error
      }, auth.status);
    }

    const userId = auth.user.id;

    const [downloads, favorites] = await Promise.all([
      env.DB.prepare(`
        SELECT
          id,
          model_id,
          model_name,
          model_owner,
          model_repo,
          file_name,
          file_size,
          download_url,
          downloaded_at
        FROM user_model_downloads
        WHERE user_id = ?
        ORDER BY downloaded_at DESC
        LIMIT 200
      `).bind(userId).all(),

      env.DB.prepare(`
        SELECT
          id,
          model_id,
          model_name,
          model_owner,
          model_repo,
          model_url,
          created_at
        FROM user_model_favorites
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 200
      `).bind(userId).all()
    ]);

    return json({
      success: true,
      data: {
        downloads: downloads.results || [],
        favorites: favorites.results || [],
        statistics: {
          downloads: downloads.results?.length || 0,
          favorites: favorites.results?.length || 0
        }
      }
    });
  } catch (error) {
    console.error("获取我的模型失败：", error);

    return json({
      success: false,
      message: "获取模型数据失败"
    }, 500);
  }
}
