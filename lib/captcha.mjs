// mCloud (yun.139.com) 登录相关：滑块验证码 + 短信验证码
// 加密参数来自 https://yun.139.com/fe/captcha/captcha.js（实测逆向）
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto"

const BODY_KEY = Buffer.from("h7DLzCTAjn+altjy2a9E9FSt7AC6pmx1", "utf8") // 32 bytes -> AES-256-CBC
const PUZZLE_KEY = Buffer.from("CREATPUZZLE03F9A", "utf8")               // 16 bytes -> AES-128-CBC
const API = "https://user-njs.yun.139.com/user"

const b64 = (b) => Buffer.from(b).toString("base64")

function randAlpha(n) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  let s = ""
  for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

// 请求体加密：base64(iv(16B) || AES-256-CBC(JSON, key=BODY_KEY, iv))
export function encryptBody(obj) {
  const iv = randomBytes(16)
  const c = createCipheriv("aes-256-cbc", BODY_KEY, iv)
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()])
  return b64(Buffer.concat([iv, ct]))
}

// 响应体解密（同 key）
export function decryptBody(text) {
  const b = Buffer.from(String(text), "base64")
  const iv = b.subarray(0, 16)
  const ct = b.subarray(16)
  const d = createDecipheriv("aes-256-cbc", BODY_KEY, iv)
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8")
}

// puzzleVerfycode：base64(iv(16 chars) || AES-128-CBC(String(offset), key=PUZZLE_KEY, iv))
export function puzzleCode(offset) {
  const iv = Buffer.from(randAlpha(16), "utf8")
  const c = createCipheriv("aes-128-cbc", PUZZLE_KEY, iv)
  const ct = Buffer.concat([c.update(String(Math.round(offset)), "utf8"), c.final()])
  return b64(Buffer.concat([iv, ct]))
}

function deviceInfo(deviceId) {
  return `1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00|${deviceId || ""}|02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|`
}

async function post(path, body, { deviceId, nation = "86", encrypted = false } = {}) {
  const dev = deviceInfo(deviceId)
  const headers = {
    "content-type": "application/json;charset=UTF-8",
    "x-deviceinfo": dev,
    "x-yun-client-info": dev,
    "user-agent": "okhttp/4.12.0",
  }
  let payload
  if (encrypted) {
    headers["hcy-cool-flag"] = "1"
    headers["x-Nationcode"] = nation
    payload = encryptBody(body)
  } else {
    payload = JSON.stringify(body)
  }
  const r = await fetch(API + path, { method: "POST", headers, body: payload })
  const text = await r.text()
  let json
  try {
    let payloadText = text
    // 加密响应是「JSON 字符串包着 base64 密文」
    try {
      const p = JSON.parse(text)
      if (typeof p === "string") payloadText = p
    } catch {}
    json = JSON.parse(encrypted ? decryptBody(payloadText) : payloadText)
  } catch {
    json = { raw: text, status: r.status }
  }
  return { status: r.status, json }
}

// 1) 取滑块图（type=2）
export async function getCaptcha(phone, opts = {}) {
  return post("/verfycode", { account: phone, type: 2 }, opts)
}

// 2) 提交滑块偏移并发送短信；offset 为原图坐标（滑块位移 * picWidth / 滑块宽）
export async function sendSms(phone, offset, opts = {}) {
  const body = {
    phoneNumber: phone,
    reqType: "3",
    mode: "0",
    clientType: "414",
    random: String(Date.now()) + String(Math.floor(Math.random() * 1000)),
    puzzleVerfycode: puzzleCode(offset),
  }
  return post("/sms/getSmsCode", body, { ...opts, encrypted: true })
}

// 3) 校验短信验证码
export async function checkSms(phone, secinfo, recordID, opts = {}) {
  // 实测：短信验证码放在 secinfo 字段（放 recordID/pwd 会报 "短信验证码不能为空" 9103）
  const body = { phoneNumber: phone, recordID: recordID || "", reqType: "3", secinfo: secinfo || "" }
  // 明文提交，便于拿到可读的错误信息（加密通道的响应解析不稳定）
  return post("/sms/checkSmsCode", body, { ...opts, encrypted: false })
}
