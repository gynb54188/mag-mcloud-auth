// 额度：RHR135 = AI tokens（总量 / 已用），来自权益接口
//   POST https://ypqy.mcloud.139.com/isbo2/openApi/queryAvailableBenefitV2
//        body {"account":{"userDomainId":""}}（可空账号）
const BENEFIT_URL = "https://ypqy.mcloud.139.com/isbo2/openApi/queryAvailableBenefitV2"
const AI_TOKEN_NO = "RHR135"

export async function fetchAiTokens(authorization) {
  try {
    const r = await fetch(BENEFIT_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization,
        "user-agent": "okhttp/4.12.0",
      },
      body: JSON.stringify({ account: { userDomainId: "" } }),
      signal: AbortSignal.timeout(15000),
    })
    const j = await r.json().catch(() => null)
    const list = (j && j.userAvailableBenefitList) || []
    const hit = list.find((b) => b && b.benefitNo === AI_TOKEN_NO)
    if (!hit) return { ok: false, message: "账号没有 AI tokens 权益（RHR135）" }
    const limit = Number(hit.benefitValue) || 0
    const used = Number(hit.benefitUsed) || 0
    return {
      ok: true,
      limit,
      used,
      remaining: Math.max(0, limit - used),
      desc: hit.benefitDesc || hit.benefitName || "AI tokens",
    }
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) }
  }
}

const fmt = (n) => new Intl.NumberFormat("en-US").format(Math.round(n))

/**
 * 组装 magpie 的 usage 返回值。
 * used 是 0-100 的百分比（路由排序用），文本窗口用 text:true。
 */
export function buildUsage(tokens, account) {
  if (!tokens || !tokens.ok) {
    return { error: (tokens && tokens.message) || "取额度失败", windows: [] }
  }
  const { limit, used, remaining } = tokens
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const windows = [
    {
      name: "AI tokens（本月）",
      used: percent,
      amount: used,
      limit,
      unit: "tokens",
      display: `${fmt(used)} / ${fmt(limit)} tokens`,
      ...(limit > 0 ? { runsOut: remaining } : {}),
    },
    {
      name: "剩余额度",
      used: 0,
      text: true,
      aside: true,
      display: `${fmt(remaining)} tokens`,
    },
  ]
  const out = { plan: "移动云盘 AI", windows }
  if (account && account.name) out.user = account.name
  if (remaining <= 0) out.error = "本月 AI tokens 已用完，等下个周期重置"
  return out
}
