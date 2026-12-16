// 解析用户粘贴的凭据：支持整段 cookie、authorization 值、Basic 串、裸 token + 手机号
// 统一产出 { authorization, phone }
const TOKEN_RE = /^(?:[A-Za-z0-9_\-+/=.]+\|)?\d\|\w+\|\d+\|/ // 形如 AYGBergP|1|RCS|1800004755251|...

export function phoneOfBasic(auth) {
  try {
    const raw = Buffer.from(String(auth).replace(/^Basic\s+/i, ""), "base64").toString("utf8")
    const m = raw.match(/(?:mobile|pc):(\d{11})/)
    if (m) return m[1]
  } catch {}
  return ""
}

export function basicOf(phone, token) {
  return "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64")
}

/**
 * @param {string} raw 用户粘贴的内容
 * @param {string} [phoneHint] 单独填的手机号（粘贴裸 token 时需要）
 * @returns {{ok:boolean, authorization?:string, phone?:string, message?:string}}
 */
export function parseCredential(raw, phoneHint) {
  let text = String(raw || "").trim()
  if (!text) return { ok: false, message: "请粘贴 cookie 或 Basic 凭据" }

  // 1) 已经是 Basic 串
  if (/^Basic\s+/i.test(text)) {
    const auth = text.replace(/\s+/g, " ").trim()
    const phone = phoneOfBasic(auth) || String(phoneHint || "").trim()
    if (!phone) return { ok: false, message: "无法从凭据里解析手机号，请另外填写手机号" }
    return { ok: true, authorization: auth, phone }
  }

  // 2) 整段 cookie（可能带 Cookie: 前缀，用 ; 或 , 分隔）
  if (/authorization\s*=/i.test(text)) {
    const m = text.match(/authorization\s*=\s*([^;,]+)/i)
    if (m && m[1]) {
      const val = decodeURIComponent(m[1].trim())
      if (/^Basic\s+/i.test(val)) {
        const phone = phoneOfBasic(val) || String(phoneHint || "").trim()
        if (!phone) return { ok: false, message: "无法解析手机号，请另外填写" }
        return { ok: true, authorization: val, phone }
      }
      // cookie 里的值可能不带 Basic 前缀
      const phone = String(phoneHint || "").trim()
      if (!phone) return { ok: false, message: "cookie 里的 authorization 不是 Basic 串，请另外填写手机号" }
      return { ok: true, authorization: basicOf(phone, val), phone }
    }
  }

  // 3) 裸 token（App 的 fasdk_token）
  if (text.includes("|") || TOKEN_RE.test(text)) {
    const phone = String(phoneHint || "").trim()
    if (!/^1\d{10}$/.test(phone)) return { ok: false, message: "粘贴裸 token 时必须填写 11 位手机号" }
    return { ok: true, authorization: basicOf(phone, text), phone }
  }

  return { ok: false, message: "识别不出格式：请粘贴 cookie（含 authorization=）、Basic 串，或 token + 手机号" }
}
