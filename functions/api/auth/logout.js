function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie":
        "auth_token=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
    },
  });
}

export async function onRequestPost() {
  return json({
    success: true,
    message: "退出登录成功。",
  });
}