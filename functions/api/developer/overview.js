
import { getAuthenticatedUser } from "../../_lib/auth.js";

export async function onRequestGet({ request, env }) {
  const auth = await getAuthenticatedUser(request, env);

  if (auth.error) {
    return Response.json(
      { success: false, message: "请先登录" },
      { status: auth.status || 401 }
    );
  }

  const userId = auth.user.id;

  try {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);

    const todayStats = await env.DB.prepare(`
      SELECT
        COUNT(*) AS request_count,
        SUM(CASE WHEN status_code >= 200 AND status_code < 400 THEN 1 ELSE 0 END) AS success_count,
        SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS error_count,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(latency_ms), 0) AS total_latency_ms
      FROM api_request_logs
      WHERE user_id = ?
        AND date(created_at, 'unixepoch') = ?
    `).bind(userId, today).first();

    const keyStats = await env.DB.prepare(`
      SELECT
        COUNT(*) AS total_keys,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_keys
      FROM api_keys
      WHERE user_id = ?
    `).bind(userId).first();

    const recentRequests = await env.DB.prepare(`
      SELECT
        request_id,
        endpoint,
        model_id,
        provider,
        status_code,
        total_tokens,
        latency_ms,
        created_at
      FROM api_request_logs
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 10
    `).bind(userId).all();

    const requestCount = Number(todayStats?.request_count || 0);
    const successCount = Number(todayStats?.success_count || 0);
    const totalLatency = Number(todayStats?.total_latency_ms || 0);

    return Response.json({
      success: true,
      data: {
        today: {
          requestCount,
          successCount,
          errorCount: Number(todayStats?.error_count || 0),
          successRate: requestCount
            ? Number((successCount / requestCount * 100).toFixed(2))
            : 0,
          inputTokens: Number(todayStats?.input_tokens || 0),
          outputTokens: Number(todayStats?.output_tokens || 0),
          totalTokens: Number(todayStats?.total_tokens || 0),
          averageLatency: requestCount
            ? Math.round(totalLatency / requestCount)
            : 0
        },
        keys: {
          total: Number(keyStats?.total_keys || 0),
          active: Number(keyStats?.active_keys || 0)
        },
        recentRequests: recentRequests.results || []
      }
    });
  } catch (error) {
    console.error("Developer API overview error:", error);

    return Response.json(
      { success: false, message: "获取 API 管理数据失败" },
      { status: 500 }
    );
  }
}
