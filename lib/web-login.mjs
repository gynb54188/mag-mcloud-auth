// 网页版短信登录的完整加密握手 + 登录（不需要 root、不需要浏览器）
//
// 逆向自 yun.139.com/w 的 app.bb3a2ae2.js（实测各步可通）：
//   1) POST https://yun.139.com/orchestration/auth-rebuild/key/v1.0/getRsaPublicKey  body {}
//      → data.publicKey（1024 位 RSA）
//   2) AESKey = 16 位随机串；SECRET = RSA_PKCS1(AESKey, publicKey)
//   3) 之后所有请求体用 AES-256?否，AES-128-ECB(AESKey) 加密成 encryptMsg，
//      并带 mcloud-sign = md5( md5(base64(sortedBody)) + md5(ts + ":" + random) )
//   4) /user/sms/getSmsCode、/user/sms/checkSmsCode 走这套
import { createHash, randomBytes, publicEncrypt, constants, createCipheriv, createDecipheriv } from "node:crypto"

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
const ORIGIN = "https://yun.139.com"
const KEY_URL = ORIGIN + "/orchestration/auth-rebuild/key/v1.0/getRsaPublicKey"
const USER_API = "https://user-njs.yun.139.com"

const DEVICE_INFO = "1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00||02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|"

const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
const randStr = (n) => {
  let s = ""
  const b = randomBytes(n)
  for (let i = 0; i < n; i++) s += ALPHA[b[i] % ALPHA.length]
  return s
}
const md5 = (s) => createHash("md5").update(s).digest("hex")
const b64 = (s) => Buffer.from(s, "utf8").toString("base64")

// yyyy-MM-dd HH:mm:ss
function timeStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

// getNewSign：md5( md5(base64(sortedJson)) + md5(ts + ":" + random) )
export function makeSign(data, ts, random) {
  let s = ""
  if (data && typeof data === "object") {
    s = encodeURIComponent(JSON.stringify(data))
    s = s.split("").sort().join("")
  }
  const r = b64(s)
  return md5(md5(r) + md5(ts + ":" + random)).toUpperCase()
}

// AES-128-ECB/PKCS7（网页版 AESEncrypt）
function aesEncrypt(text, key) {
  const c = createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null)
  return Buffer.concat([c.update(text, "utf8"), c.final()]).toString("base64")
}
function aesDecrypt(b64text, key) {
  const d = createDecipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null)
  return Buffer.concat([d.update(Buffer.from(b64text, "base64")), d.final()]).toString("utf8")
}

// 取 RSA 公钥
async function getPublicKey() {
  // 该接口同样要 mcloud-sign（用空 body 签名即可，实测可通）
  const ts = timeStr()
  const random = randStr(16)
  const sign = makeSign({}, ts, random)
  const r = await fetch(KEY_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json;charset=UTF-8",
      "user-agent": UA,
      origin: ORIGIN,
      referer: ORIGIN + "/w/",
      "mcloud-version": "7.18.3",
      "mcloud-client": "10701",
      "mcloud-channel": "1000101",
      "mcloud-sign": `${ts},${random},${sign}`,
      "mcloud-skey": "",
      "x-m4c-caller": "PC",
      "x-m4c-src": "10002",
      "x-inner-ntwk": "2",
      "mcloud-route": "001",
    },
    body: "{}",
    signal: AbortSignal.timeout(15000),
  })
  const j = await r.json().catch(() => null)
  const pub = j && j.data && (j.data.publicKey || j.data)
  if (typeof pub !== "string" || pub.length < 100) throw new Error("获取 RSA 公钥失败")
  return pub
}

function pemOf(b64der) {
  const body = b64der.replace(/(.{64})/g, "$1\n").trim()
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`
}

/** 建立会话：返回 { aesKey, secret, headers(body) } */
export async function openSession() {
  const pub = await getPublicKey()
  const aesKey = randStr(16)
  const secret = publicEncrypt(
    { key: pemOf(pub), padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(aesKey, "utf8"),
  ).toString("base64")
  return { aesKey, secret }
}

// 带签名头调用接口（path 可为绝对 URL）
// 带签名头调用 user 接口
async function callUser(session, path, payload, extraHeaders = {}) {
  const ts = timeStr()
  const random = randStr(16)
  const sign = makeSign(payload, ts, random)
  const headers = {
    "content-type": "application/json;charset=UTF-8",
    "user-agent": UA,
    origin: ORIGIN,
    referer: ORIGIN + "/w/",
    "mcloud-version": "7.18.3",
    "mcloud-client": "10701",
    "mcloud-channel": "1000101",
    "mcloud-sign": `${ts},${random},${sign}`,
    "mcloud-skey": session.secret,
    "x-m4c-caller": "PC",
    "x-m4c-src": "10002",
    "x-inner-ntwk": "2",
    "mcloud-route": "001",
    "x-yun-api-version": "v1",
    "x-yun-app-channel": "10000034",
    ...extraHeaders,
  }
  const fullUrl = /^https?:/i.test(path) ? path : USER_API + path
  const r = await fetch(fullUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  // 加密响应（hcy-cool-flag）尝试解密
  if (json && typeof json === "object" && json.data && typeof json.data === "string") {
    try { json = JSON.parse(aesDecrypt(json.data, session.aesKey)) } catch {}
  }
  return { status: r.status, json, text }
}

/** 发短信验证码（网页版同款） */
export async function sendSmsViaWeb(phone, session) {
  const s = session || (await openSession())
  // 先取滑块
  const cap = await callUser(s, "/user/verfycode", { account: phone, type: 2 }, { "x-deviceinfo": DEVICE_INFO })
  const capData = cap.json && (cap.json.data || cap.json)
  if (!capData || !capData.puzzleLeft) {
    return { ok: false, message: `取滑块失败：${(cap.json && (cap.json.message || cap.json.code)) || cap.status}`, session: s }
  }
  const offset = solvePuzzle(capData.puzzleLeft)
  // 实测：该接口读明文顶层字段，random 必填，滑块字段名是小写 c 的 puzzleVerfycode
  const payload = {
    account: phone,
    reqType: "3",
    mode: 0,
    random: randStr(32).toUpperCase(),
    puzzleVerfycode: offset,
  }
  const r = await callUser(s, "/user/sms/getSmsCode", payload, { "x-deviceinfo": DEVICE_INFO })
  const j = r.json || {}
  const code = String(j.code || j.statusCode || "")
  if (code === "0000" || code === "0" || j.success === true) return { ok: true, message: "验证码已发送", session: s }
  const map = {
    "200059508": "今日短信验证码次数已达上限，请明天再试",
    "200059514": "今日短信验证码次数已达上限，请明天再试",
    "200050437": "发送太频繁，请等 50 秒后再试",
    "200059554": "需要先通过滑块验证",
  }
  return { ok: false, message: map[code] || `${j.message || "发送失败"} (${code})`, session: s }
}


const LOGIN_URL = "https://yun.139.com/orchestration/auth-rebuild/permission/v1.0/login"

/**
 * 真正的登录：短信码校验 + 换取登录票据（token 在这里才有）
 * body: { encryptMsg: AES(inner), clientId, autoLogin, returnToken:true }
 * inner: { dycPwd:<验证码>, loginStyle:"passSMS", ifOpenAccount:0, verType:1,
 *          clientEnv:"3", setCookie:0, account:<手机号> }
 */
export async function loginBySms(phone, code, session) {
  const s = session || (await openSession())
  const inner = {
    dycPwd: String(code),
    loginStyle: "passSMS",
    ifOpenAccount: 0,
    verType: 1,
    clientEnv: "3",
    setCookie: 0,
    account: phone,
  }
  const payload = {
    encryptMsg: aesEncrypt(JSON.stringify(inner), s.aesKey),
    clientId: "10701",
    autoLogin: false,
    returnToken: true,
  }
  const r = await callUser(s, LOGIN_URL, payload)
  const j = r.json || {}
  const data = j.data || {}
  const result = data.result || {}
  const rc = String(result.resultCode || j.code || "")
  if (rc === "0" || rc === "0000") {
    const token = data.token || data.accessToken || ""
    if (!token) return { ok: false, message: "登录成功但没有返回 token", raw: data }
    return {
      ok: true,
      token,
      sbc: data.sbc || "",
      nationCode: data.nationCode || "",
      userDomainId: data.userDomainId || "",
      raw: data,
    }
  }
  const map = {
    "9441": "验证码不正确",
    "9103": "验证码不能为空",
    "200059522": "验证码失败次数达上限，请重新获取",
  }
  return { ok: false, message: map[rc] || `${result.resultDesc || j.message || "登录失败"} (${rc})`, raw: data }
}

// 滑块偏移解密（CREATPUZZLE03F9A，AES-128-CBC，iv 前缀）
export function solvePuzzle(puzzleLeft) {
  const K = Buffer.from("CREATPUZZLE03F9A", "utf8")
  const b = Buffer.from(String(puzzleLeft), "base64")
  const d = createDecipheriv("aes-128-cbc", K, b.subarray(0, 16))
  return Number(Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8"))
}

/** 校验短信验证码 → 登录票据 */
export async function checkSmsViaWeb(phone, code, session) {
  const s = session || (await openSession())
  // 实测：字段是 phoneNumber + secinfo（验证码），带 random
  const payload = {
    phoneNumber: phone,
    reqType: "3",
    random: randStr(32).toUpperCase(),
    secinfo: String(code),
  }
  const r = await callUser(s, "/user/sms/checkSmsCode", payload)
  const j = r.json || {}
  const okCode = j.code === "0000" || j.code === "0" || j.success === true
  if (!okCode) {
    const map = { "9441": "验证码不正确", "9103": "验证码不能为空" }
    return { ok: false, message: map[String(j.code)] || `${j.message || "验证失败"} (${j.code || r.status})`, raw: j }
  }
  const data = j.data || {}
  const token = data.token || data.accessToken || ""
  return { ok: true, token, sessionID: data.sessionID || "", raw: j }
}
