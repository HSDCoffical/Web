const CLOUDMAIL_BASE_URL = "https://lianggongoffice.dpdns.org/api";

const SENDER_ACCOUNT_ID = 1;
const SENDER_EMAIL = "xuexiang@lianggongoffice.dpdns.org"; 

/**
 * 通过 CloudMail 发送邮件
 */
export async function sendCloudMail(
  env,
  {
    to,
    subject,
    text = "",
    html = "",
  }
) {
  const email = env.CLOUDMAIL_EMAIL;
  const password = env.CLOUDMAIL_PASSWORD;

  // 检查服务端配置
  if (!email || !password) {
    console.error("CloudMail 配置缺失", {
      hasEmail: !!email,
      hasPassword: !!password,
    });

    throw new Error("CloudMail 服务端配置缺失");
  }

  // 检查邮件参数
  if (!to || !subject || (!text && !html)) {
    throw new Error("邮件参数不完整");
  }

  // 第一步：登录 CloudMail
  let loginResponse;
  let loginData;

  try {
    loginResponse = await fetch(
      `${CLOUDMAIL_BASE_URL}/login`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          password,
        }),
      }
    );

    loginData = await loginResponse.json();
  } catch (error) {
    console.error("CloudMail 登录请求异常", error);
    throw new Error("CloudMail 登录请求失败");
  }

  // 检查登录结果
  if (
    !loginResponse.ok ||
    loginData?.code !== 200 ||
    !loginData?.data?.token
  ) {
    console.error("CloudMail 登录失败", {
      status: loginResponse.status,
      code: loginData?.code,
      message: loginData?.message,
      hasToken: !!loginData?.data?.token,
    });

    throw new Error(
      loginData?.message || "CloudMail 管理员认证失败"
    );
  }

  const token = loginData.data.token;

  // 第二步：发送邮件
  let sendResponse;
  let sendData;

  try {
    sendResponse = await fetch(
      `${CLOUDMAIL_BASE_URL}/email/send`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: token,
        },
        body: JSON.stringify({
          accountId: SENDER_ACCOUNT_ID,
          subject,
          text,
          content: html || text,
          receiveEmail: [to],
        }),
      }
    );

    sendData = await sendResponse.json();
  } catch (error) {
    console.error("CloudMail 邮件发送请求异常", error);
    throw new Error("CloudMail 邮件发送请求失败");
  }

  // 检查发送结果
  if (
    !sendResponse.ok ||
    sendData?.code !== 200
  ) {
    console.error("CloudMail 发送失败", {
      status: sendResponse.status,
      code: sendData?.code,
      message: sendData?.message,
    });

    throw new Error(
      sendData?.message || "CloudMail 邮件发送失败"
    );
  }

  console.log("CloudMail 邮件发送成功", {
    recipient: to,
    sender: SENDER_EMAIL,
  });

  return {
    success: true,
    sender: SENDER_EMAIL,
  };
}