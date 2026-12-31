const CLOUDMAIL_BASE_URL = "https://lianggongoffice.dpdns.org/api";
const SENDER_ACCOUNT_ID = 1;
const SENDER_EMAIL = "xuexiang@lianggongoffice.dpdns.org";

export async function sendCloudMail(env, {
  to,
  subject,
  text = "",
  html = "",
}) {
  const email = env.CLOUDMAIL_EMAIL;
  const password = env.CLOUDMAIL_PASSWORD;

  if (!email || !password) {
    throw new Error("CloudMail 服务端配置缺失");
  }

  if (!to || !subject || (!text && !html)) {
    throw new Error("邮件参数不完整");
  }

  // 登录 CloudMail
  const loginResponse = await fetch(`${CLOUDMAIL_BASE_URL}/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });

  const loginData = await loginResponse.json().catch(() => null);

  if (
    !loginResponse.ok ||
    loginData?.code !== 200 ||
    !loginData?.data?.token
  ) {
    console.error("CloudMail 登录失败", {
      status: loginResponse.status,
      code: loginData?.code,
    });
    throw new Error("CloudMail 管理员认证失败");
  }

  // 发送邮件
  const sendResponse = await fetch(`${CLOUDMAIL_BASE_URL}/email/send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: loginData.data.token,
    },
    body: JSON.stringify({
      accountId: SENDER_ACCOUNT_ID,
      subject,
      text,
      content: html || text,
      receiveEmail: [to],
    }),
  });

  const sendData = await sendResponse.json().catch(() => null);

  if (!sendResponse.ok || sendData?.code !== 200) {
    console.error("CloudMail 发送失败", {
      status: sendResponse.status,
      code: sendData?.code,
      message: sendData?.message,
    });
    throw new Error("邮件发送失败");
  }

  return {
    success: true,
    sender: SENDER_EMAIL,
  };
}