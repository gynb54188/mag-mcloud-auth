// 解析用户粘贴的凭据：整段 cookie / Basic 串 / 裸 token / DevTools 表格复制
// 手机号优先从 Basic 串里解，其次从 cookie 的 phn 字段、再从文本里的 11 位数字兜底
const BASIC_RE = /Basic\s+([A-Za-z0-9+/=]{16,})/i
const AUTH_KV_RE = /authorization["'\s]*[=:]\s*["']?([^"';\s,}]{16,})/i
const PHN_RE = /(?:phn|phone|mobile)["'\s]*[=:]\s*["']?([A-Za-z0-9+/=%]{12,})/i
const TOKEN_SHAPE = /\|1\|(?:RCS|SMS)\|\d{10,}\|/i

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

// 从任意文本里找 11 位手机号（1 开头）
function phoneInText(text) {
  // 先试 phn 的 base64（cookie 里常见）
  const p = String(text).match(PHN_RE)
  if (p && p[1]) {
    try {
      const dec = Buffer.from(decodeURIComponent(p[1]), "base64").toString("utf8")
      if (/^1\d{10}$/.test(dec)) return dec
    } catch {}
  }
  // 再试裸的 11 位数字
  const m = String(text).match(/(?<!\d)(1[3-9]\d{9})(?!\d)/)
  return m ? m[1] : ""
}

/**
 * @param {string} raw 用户粘贴的内容（cookie / Basic / 裸 token 均可）
 * @param {string} [phoneHint] 可选手机号
 */
export function parseCredential(raw, phoneHint) {
  const text = String(raw || "").trim()
  if (!text) return { ok: false, message: "请粘贴浏览器 cookie 或 Basic 凭据" }

  const hint = /^1\d{10}$/.test(String(phoneHint || "").trim()) ? String(phoneHint).trim() : ""

  // 1) 文本里出现 Basic 串（整段 cookie 也常含）
  const b = text.match(BASIC_RE)
  if (b && b[1]) {
    const auth = "Basic " + b[1]
    const phone = phoneOfBasic(auth) || hint || phoneInText(text)
    if (!phone) return { ok: false, message: "这条凭据里没有手机号，请另外填写手机号" }
    return { ok: true, authorization: auth, phone }
  }

  // 2) authorization=xxx 但值不带 Basic 前缀
  const kv = text.match(AUTH_KV_RE)
  if (kv && kv[1]) {
    const val = decodeURIComponent(kv[1].trim())
    if (/^Basic\s+/i.test(val)) {
      const phone = phoneOfBasic(val) || hint || phoneInText(text)
      if (!phone) return { ok: false, message: "这条凭据里没有手机号，请另外填写手机号" }
      return { ok: true, authorization: val, phone }
    }
    const phone = hint || phoneInText(text)
    if (!phone) return { ok: false, message: "cookie 里的 authorization 不是 Basic 串，请另外填写手机号" }
    return { ok: true, authorization: basicOf(phone, val), phone }
  }

  // 3) 裸 token（App 的 fasdk_token，形如 xxx|1|RCS|<数字>|yyy）
  if (TOKEN_SHAPE.test(text) || /^[A-Za-z0-9]{8,}\|1\|/.test(text)) {
    const token = text.split(/\s/)[0]
    const phone = hint || phoneInText(text)
    if (!phone) return { ok: false, message: "这是 App 的 token，需要同时填写 11 位手机号" }
    return { ok: true, authorization: basicOf(phone, token), phone }
  }

  // 4) 纯 base64 的 Basic 载荷（用户只复制了冒号后面那段）
  if (/^[A-Za-z0-9+/=]{40,}$/.test(text)) {
    const auth = "Basic " + text
    const phone = phoneOfBasic(auth)
    if (phone) return { ok: true, authorization: auth, phone }
  }

  return { ok: false, message: "识别不出格式：整段 cookie（含 authorization）、Basic 串、或 App token + 手机号 都行" }
}
