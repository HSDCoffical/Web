export async function onRequestGet({ env }) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };

  try {
    if (!env.DB) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "D1 数据库绑定不存在，请检查 DB 绑定。",
        }),
        { status: 503, headers }
      );
    }

    // 测试 D1 是否可以正常执行 SQL
    const test = await env.DB
      .prepare("SELECT 1 AS connected")
      .first();

    // 检查节点表是否存在
    const table = await env.DB
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
      )
      .bind("ai_nodes")
      .first();

    return new Response(
      JSON.stringify({
        success: true,
        database: test?.connected === 1 ? "connected" : "error",
        nodeTable: table ? "exists" : "missing",
        message: table
          ? "D1 连接成功，节点数据表已就绪。"
          : "D1 连接成功，但 ai_nodes 数据表不存在。",
      }),
      { status: 200, headers }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        success: false,
        message: "D1 数据库测试失败。",
        error: String(error?.message || error),
      }),
      { status: 500, headers }
    );
  }
}