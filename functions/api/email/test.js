
import { sendCloudMail } from "../../_lib/cloudmail.js";

export async function onRequestPost(context) {
  const { request, env } = context;

  const origin = request.headers.get("Origin");
  const requestOrigin = new URL(request.url).origin;

  if (origin && origin !== requestOrigin) {
    return Response.json(
      { success: false, message: "请求来源不合法" },
      { status: 403 }
    );
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, message: "请求格式错误" },
      { status: 400 }
    );
  }

  const to = typeof body.to === "string" ? body.to.trim() : "";

  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)
  ) {
    return Response.json(
      { success: false, message: "邮箱地址格式不正确" },
      { status: 400 }
    );
  }

  try {
    await sendCloudMail(env, {
      to,
      subject: "凉宫数据 CloudMail 接入测试",
      text: "恭喜！凉宫数据 AI 控制台已成功接入 CloudMail 邮件服务。",
      html: "<h2>凉宫数据</h2><p>CloudMail 邮件服务接入成功！</p>",
    });

    return Response.json({
      success: true,
      message: "测试邮件发送成功",
    });
  } catch (error) {
    console.error("邮件测试接口失败", error);

    return Response.json(
      {
        success: false,
        message: "邮件发送失败，请检查 CloudMail 配置",
      },
      { status: 502 }
    );
  }
}
