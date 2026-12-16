// AAS 短信登录（tellin 通道）：手机号 → 滑块 → 短信 → verifyDyncPasswd → token
// token 即 App 里的 fasdk_token（AI 用它做 Basic 鉴权）
import { createDecipheriv, randomBytes, createHash } from "node:crypto"
import { getCaptcha, puzzleCode } from "./captcha.mjs"

const PUZZLE_KEY = Buffer.from("CREATPUZZLE03F9A", "utf8")
const AAS = "https://aas.caiyun.feixin.10086.cn/tellin"
const DEV = "1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00||02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|"

const H = {
  "content-type": "text/xml; charset=utf-8",
  "Accept-Charset": "UTF-8",
  "x-SvcType": "1",
  "x-NetType": "1",
  "x-huawei-channelSrc": "10000023",
  "x-DeviceInfo": DEV,
  "x-MM-Source": "000",
  Accept: "text/html,application/xhtml+xml,application/xml;",
  "Accept-Language": "zh-CN",
  "user-agent": "okhttp/4.12.0",
}

const lastRandom = new Map()
const lastSend = new Map()

export function solvePuzzleLeft(puzzleLeft) {
  const b = Buffer.from(puzzleLeft, "base64")
  const d = createDecipheriv("aes-128-cbc", PUZZLE_KEY, b.subarray(0, 16))
  return Number(Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8"))
}

export function newDeviceId() {
  return randomBytes(16).toString("hex").toUpperCase()
}

const tag = (xml, name) => {
  const m = String(xml).match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
  return m ? m[1].trim() : ""
}

// 1) 发短信（60s 内重复点击直接复用上次结果，避免 200050437）
export async function sendCode(phone) {
  const now = Date.now()
  const prev = lastSend.get(phone)
  if (prev && now - prev.at < 60000 && prev.result && prev.result.ok) {
    return { ok: true, message: "验证码已发送（60 秒内不会重复发送）", cached: true }
  }
  try {
    const cap = await getCaptcha(phone, {})
    const d = cap.json && cap.json.data
    if (!d || !d.puzzleLeft) return { ok: false, message: "获取滑块失败，请稍后重试" }
    const offset = solvePuzzleLeft(d.puzzleLeft)
    const random = String(now)
    lastRandom.set(phone, random)
    const xml = `<getDyncPasswdReq><account>${phone}</account><msisdn>${phone}</msisdn><reqType>3</reqType><mode>0</mode><clientType>414</clientType><random>${random}</random><puzzleVerfycode>${puzzleCode(offset)}</puzzleVerfycode></getDyncPasswdReq>`
    const r = await fetch(`${AAS}/getDyncPasswd.do`, { method: "POST", headers: H, body: xml })
    const t = await r.text()
    const ret = tag(t, "return")
    const desc = tag(t, "desc")
    let result
    if (ret === "0") result = { ok: true, message: "验证码已发送" }
    else if (ret === "200050437") result = { ok: false, message: "发送太频繁，请等 50 秒后再点一次" }
    else if (ret === "200059508" || ret === "200059514") result = { ok: false, message: `${desc || "今日短信额度已用完"}（${ret}），请明天再试` }
    else result = { ok: false, message: `${desc || "发送失败"} (${ret})` }
    lastSend.set(phone, { at: now, result })
    return result
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) }
  }
}

// 2) 校验验证码 → token
export async function verifyCode(phone, code) {
  if (!/^\d{4,8}$/.test(code || "")) return { ok: false, message: "验证码格式不正确" }
  const md5 = (x) => createHash("md5").update(String(x)).digest("hex")
  const rnd = lastRandom.get(phone) || ""
  const candidates = [
    ["raw", code],
    ["md5", md5(code)],
    ["md5(phone+code)", md5(phone + code)],
    ["md5(code+phone)", md5(code + phone)],
    ["md5(phone+code+random)", md5(phone + code + rnd)],
    ["md5(random+phone+code)", md5(rnd + phone + code)],
  ]
  let lastRet = ""
  let lastDesc = ""
  let lastRaw = ""
  for (const [name, secinfo] of candidates) {
    const xml = `<verifyDyncPasswdReq><account>${phone}</account><msisdn>${phone}</msisdn><reqType>3</reqType><secinfo>${secinfo}</secinfo></verifyDyncPasswdReq>`
    const r = await fetch(`${AAS}/verifyDyncPasswd.do`, { method: "POST", headers: H, body: xml })
    const t = await r.text()
    lastRaw = t
    const ret = tag(t, "return")
    lastRet = ret
    lastDesc = tag(t, "desc")
    if (ret === "0") {
      const token = tag(t, "token") || tag(t, "fasdkToken") || tag(t, "accessToken")
      const sessionID = tag(t, "sessionID") || tag(t, "sessionId")
      const expire = tag(t, "expiretime") || tag(t, "expireTime")
      const opaque = tag(t, "content") || tag(t, "loginInfo") || tag(t, "data")
      if (!token) {
        // verifyDyncPasswd 只校验短信码，真正的登录票据在后续 commonLogin；
        // 这里明确告诉调用方可以改用「从已登录的 App 自动读取」
        return {
          ok: false,
          needAdb: true,
          message: "短信校验通过，但该接口不返回登录票据（token 在后续 commonLogin）。请改用「从已登录的 App 自动读取」这一项。",
          raw: t,
          opaque,
        }
      }
      return {
        ok: true,
        cred: {
          authorization: "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64"),
          deviceId: newDeviceId(),
          userId: sessionID || "",
          phone,
          expire,
          via: name,
        },
      }
    }
    if (ret === "9441") continue
    break
  }
  if (lastRet === "9103") return { ok: false, message: "验证码不能为空，请重新输入" }
  return { ok: false, message: `${lastDesc || "验证失败"} (${lastRet})`, raw: lastRaw }
}
