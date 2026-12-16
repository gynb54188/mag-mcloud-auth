// AAS 短信登录（tellin 通道）：手机号 → 滑块 → 短信 → verifyDyncPasswd → token
// 这是 App「短信验证码登录」真正产出登录态的那条链（fasdk_token 就来自这里）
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

export function solvePuzzleLeft(puzzleLeft) {
  const b = Buffer.from(puzzleLeft, "base64")
  const d = createDecipheriv("aes-128-cbc", PUZZLE_KEY, b.subarray(0, 16))
  return Number(Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8"))
}

export function newDeviceId() {
  return randomBytes(16).toString("hex").toUpperCase()
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
  return m ? m[1] : ""
}

// 1) 发短信
export async function sendCode(phone) {
  try {
    const cap = await getCaptcha(phone, {})
    const d = cap.json && cap.json.data
    if (!d || !d.puzzleLeft) return { ok: false, message: "获取滑块失败" }
    const offset = solvePuzzleLeft(d.puzzleLeft)
    const random = String(Date.now())
    lastRandom.set(phone, random)
    const xml = `<getDyncPasswdReq><account>${phone}</account><msisdn>${phone}</msisdn><reqType>3</reqType><mode>0</mode><clientType>414</clientType><random>${random}</random><puzzleVerfycode>${puzzleCode(offset)}</puzzleVerfycode></getDyncPasswdReq>`
    const r = await fetch(`${AAS}/getDyncPasswd.do`, { method: "POST", headers: H, body: xml })
    const t = await r.text()
    const ret = tag(t, "return")
    if (ret === "0") return { ok: true, message: "验证码已发送" }
    return { ok: false, message: `${tag(t, "desc") || "发送失败"} (${ret})` }
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) }
  }
}

// 2) 校验验证码 → token / sessionID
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
  let lastDesc = ""
  let lastRet = ""
  for (const [name, secinfo] of candidates) {
    const xml = `<verifyDyncPasswdReq><account>${phone}</account><msisdn>${phone}</msisdn><reqType>3</reqType><secinfo>${secinfo}</secinfo></verifyDyncPasswdReq>`
    const r = await fetch(`${AAS}/verifyDyncPasswd.do`, { method: "POST", headers: H, body: xml })
    const t = await r.text()
    const ret = tag(t, "return")
    lastRet = ret
    lastDesc = tag(t, "desc")
    if (ret === "0") {
      const token = tag(t, "token")
      const sessionID = tag(t, "sessionID")
      const expire = tag(t, "expiretime")
      return {
        ok: true,
        cred: {
          authorization: "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64"),
          deviceId: newDeviceId(),
          userId: sessionID,
          phone,
          expire,
          via: name,
          raw: t.slice(0, 400),
        },
      }
    }
    if (ret === "9441") continue
    break
  }
  return { ok: false, message: `${lastDesc || "验证失败"} (${lastRet})` }
}
