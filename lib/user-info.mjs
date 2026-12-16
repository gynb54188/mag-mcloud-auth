// 从 Basic token 反查 userDomainId（AI 的 config/get 需要它，且必须与 token 一致）
const USER_API = "https://user-njs.yun.139.com/user"

// Basic base64(mobile:<手机号>:<token>) → 手机号
export function phoneOfToken(authorization) {
  try {
    const raw = Buffer.from(String(authorization).replace(/^Basic\s+/i, ""), "base64").toString("utf8")
    const parts = raw.split(":")
    if (parts.length >= 2 && /^\d{5,15}$/.test(parts[1])) return parts[1]
  } catch {}
  return ""
}

export function deviceInfoOf(deviceId) {
  return `1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00|${deviceId || ""}|02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|`
}

// 用 token 调 user/getUser，拿 userDomainId / phoneNumber
export async function fetchUserInfo(authorization, deviceId) {
  const dev = deviceInfoOf(deviceId)
  const headers = {
    "content-type": "application/json;charset=UTF-8",
    "x-yun-client-info": dev,
    "x-deviceinfo": dev,
    authorization,
    "user-agent": "okhttp/4.12.0",
  }
  // getUser 需要 body 带手机号（实测：空 body 会返回「用户手机号格式错误」）
  const phone = phoneOfToken(authorization)
  const body = phone ? JSON.stringify({ phoneNumber: phone }) : "{}"
  const r = await fetch(`${USER_API}/getUser`, { method: "POST", headers, body, signal: AbortSignal.timeout(15000) })
  const j = await r.json().catch(() => null)
  if (!j || j.success !== true || !j.data) {
    return { ok: false, message: (j && (j.message || j.code)) || "getUser 失败" }
  }
  return { ok: true, data: j.data, userDomainId: String(j.data.userDomainId || ""), phone: String(j.data.phoneNumber || "") }
}

// 校验凭据：config/get 同时校验 token 与 userId，userId 缺失/不符时用 getUser 自动补齐
export async function verifyAiCred(cred) {
  if (!cred || !cred.authorization) return { ok: false, message: "缺少 authorization" }
  const HOST = "ai.yun.139.com"
  const dev = `1||1|13.4.2|HUAWEI|DCO-AL00|${cred.deviceId || ""}||android 12|||||`
  const call = async (userId) => {
    const r = await fetch(`https://${HOST}/api/outer/assistant/config/get`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: cred.authorization,
        "x-yun-api-version": "v1",
        "x-yun-app-channel": "101",
        "x-yun-client-info": dev,
        "x-yun-uni": userId || "",
      },
      body: JSON.stringify({ userId: userId || "", sourceChannel: "101" }),
      signal: AbortSignal.timeout(15000),
    })
    return r.json().catch(() => null)
  }

  let j = await call(cred.userId || "")
  if (j && j.success === true) return { ok: true, userId: cred.userId || "" }

  const code = j && j.code
  // 令牌失效
  if (code === "01000003") return { ok: false, message: "令牌失效，请重新登录" }

  // userId 不一致或缺失 → 用 token 自己查
  if (code === "10030317" || !cred.userId) {
    const u = await fetchUserInfo(cred.authorization, cred.deviceId)
    if (!u.ok || !u.userDomainId) return { ok: false, message: `无法获取 userId：${u.message || "未知"}` }
    j = await call(u.userDomainId)
    if (j && j.success === true) {
      return { ok: true, userId: u.userDomainId, phone: u.phone, patched: true }
    }
    return { ok: false, message: (j && (j.message || j.code)) || "AI 校验失败" }
  }

  return { ok: false, message: (j && (j.message || j.code)) || "AI 校验失败" }
}
