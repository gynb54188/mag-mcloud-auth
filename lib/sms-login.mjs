// 短信登录（不打开网页）：发送验证码 + 校验验证码
import { createHash, randomBytes } from "node:crypto"
import { getCaptcha, puzzleCode, checkSms } from "./captcha.mjs"
import { createDecipheriv } from "node:crypto"

const PUZZLE_KEY = Buffer.from("CREATPUZZLE03F9A", "utf8")
const lastRandom = new Map()

export function solvePuzzleLeft(puzzleLeft) {
  const b = Buffer.from(puzzleLeft, "base64")
  const d = createDecipheriv("aes-128-cbc", PUZZLE_KEY, b.subarray(0, 16))
  return Number(Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8"))
}

export function newDeviceId() {
  return randomBytes(16).toString("hex").toUpperCase()
}

const DEV = "1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00||02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|"

// 1) 手机号 → 滑块自动解 → 发短信
export async function sendSmsCode(phone) {
  try {
    const cap = await getCaptcha(phone, {})
    const d = cap.json && cap.json.data
    if (!d || !d.puzzleLeft) return { ok: false, message: "获取滑块失败，请稍后重试" }
    const offset = solvePuzzleLeft(d.puzzleLeft)
    const random = String(Date.now())
    lastRandom.set(phone, random)
    const body = {
      phoneNumber: phone, reqType: "3", mode: "0", clientType: "414",
      random, puzzleVerfycode: puzzleCode(offset),
    }
    const r = await fetch("https://user-njs.yun.139.com/user/sms/getSmsCode", {
      method: "POST",
      headers: { "content-type": "application/json;charset=UTF-8", "x-yun-client-info": DEV, "x-deviceinfo": DEV, "user-agent": "okhttp/4.12.0" },
      body: JSON.stringify(body),
    })
    const j = await r.json().catch(() => ({}))
    if (j.success) return { ok: true, message: "验证码已发送" }
    return { ok: false, message: `${j.message || "发送失败"} (${j.code || ""})` }
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) }
  }
}

// 2) 验证码 → token（服务端把码读在 secinfo；错误 9441 时换几种编码重试）
export async function verifySmsCode(phone, code) {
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
  let last = {}
  for (const [name, secinfo] of candidates) {
    const r = await checkSms(phone, secinfo, "", {})
    const j = r.json || {}
    last = j
    if (j.success) {
      const data = j.data || {}
      const token = data.token || ""
      const cred = {
        authorization: "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64"),
        deviceId: newDeviceId(),
        userId: data.sessionID || "",
        phone,
        via: name,
      }
      return { ok: true, cred }
    }
    if (j.code === "9441") continue
    break
  }
  return { ok: false, message: `${last.message || "验证失败"} (${last.code || ""})` }
}
