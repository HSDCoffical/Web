import { sendCloudMail } from "../../_lib/cloudmail.js";

/**
 * CloudMail 邮件发送测试接口
 *
 * POST /api/email/test
 */
export async function onRequestPost(context) {
  const { request, env } = context;

  // 检查请求来源
  const origin = request.headers.get("Origin");
  const requestOrigin = new URL(request.url).origin;

  if (origin && origin !== requestOrigin) {
    return Response.json(
      {
        success: false,
        message: "请求来源不合法",
      },
      {
        status: 403,
      }
    );
  }

  // 读取请求内容
  let body;

  try {
    body = await request.json();
  } catch {
    return Response.json(
      {
        success: false,
        message: "请求数据格式错误",
      },
      {
        status: 400,
      }
    );
  }

  // 验证邮箱格式
  const to =
    typeof body.to === "string"
      ? body.to.trim()
      : "";

  const emailRegex =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailRegex.test(to)) {
    return Response.json(
      {
        success: false,
        message: "请输入正确的收件邮箱",
      },
      {
        status: 400,
      }
    );
  }

  // 发送测试邮件
  try {
    await sendCloudMail(env, {
      to,

      subject: "凉宫数据 CloudMail 接入测试",

      text:
        "恭喜！凉宫数据 AI 控制台已成功接入 CloudMail 邮件服务。",

      html: `
        <div style="
          max-width: 600px;
          margin: 30px auto;
          padding: 28px;
          font-family: Arial, sans-serif;
          color: #333;
          border: 1px solid #eee;
          border-radius: 12px;
        ">
          <h2 style="color: #2563eb;">
            凉宫数据
          </h2>

          <p>
            恭喜！CloudMail 邮件服务接入成功。
          </p>

          <p>
            这是一封来自凉宫数据 AI 控制台的测试邮件。
          </p>

          <hr style="border: 0; border-top: 1px solid #eee;" />

          <p style="font-size: 12px; color: #999;">
            凉宫数据 AI 控制台
          </p>
        </div>
      `,
    });

    return Response.json({
      success: true,
      message: "测试邮件发送成功",
    });
  } catch (error) {
    console.error("邮件测试接口详细错误", error);

    return Response.json(
      {
        success: false,
        message:
          error?.message || "邮件发送失败，请检查 CloudMail 配置",
      },
      {
        status: 502,
      }
    );
  }
}