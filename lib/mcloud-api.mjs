// mCloud AI（移动云盘 AI）真实接口层
//   key    POST https://ai.yun.139.com/api/llm/apikey/get   Basic token → apikey + modelUrl + modelList
//   chat   POST {modelUrl}                                   Bearer apikey → OpenAI 兼容 chat/completions
// 实测：chat 返回标准 OpenAI 响应（含 usage），支持 stream
const HOST = "ai.yun.139.com"

export function deviceInfoOf(deviceId) {
  return `1||1|13.4.2|HUAWEI|DCO-AL00|${deviceId || ""}||android 12|||||`
}

// 用 Basic token 换 llm key + 模型表
export async function fetchLlmKey(cred) {
  if (!cred || !cred.authorization) return { ok: false, message: "缺少 authorization" }
  const headers = {
    "content-type": "application/json",
    authorization: cred.authorization,
    "x-yun-api-version": "v1",
    "x-yun-app-channel": "101",
    "x-yun-client-info": deviceInfoOf(cred.deviceId),
    "x-yun-uni": cred.userId || "",
  }
  try {
    const r = await fetch(`https://${HOST}/api/llm/apikey/get`, {
      method: "POST",
      headers,
      body: JSON.stringify({ channelId: "102001" }),
      signal: AbortSignal.timeout(20000),
    })
    const j = await r.json().catch(() => null)
    if (!j || j.success !== true || !j.data || !j.data.apikey) {
      return { ok: false, message: (j && (j.message || j.code)) || "获取 llm key 失败" }
    }
    return {
      ok: true,
      apikey: j.data.apikey,
      modelUrl: j.data.modelUrl || `https://${HOST}/api/llm/102001/v1/chat/completions`,
      models: Array.isArray(j.data.modelList) ? j.data.modelList : [],
    }
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) }
  }
}

// 把上游「HTTP 200 + 裸 JSON 错误」规整成明确的失败
export function normalizeChat(json) {
  if (!json) return { ok: false, message: "空响应" }
  if (json.error) {
    const code = json.error.code || ""
    const msg = json.error.message || json.error.msg || "上游返回错误"
    return { ok: false, message: `${msg}${code ? ` (${code})` : ""}` }
  }
  if (!Array.isArray(json.choices) || !json.choices.length) return { ok: false, message: "响应缺少 choices" }
  return { ok: true, json }
}

// 非流式 chat
export async function chatOnce({ modelUrl, apikey, body, signal }) {
  const r = await fetch(modelUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + apikey },
    body: JSON.stringify({ ...body, stream: false }),
    signal,
  })
  const json = await r.json().catch(() => null)
  const n = normalizeChat(json)
  if (!n.ok) return { ok: false, status: r.status, message: n.message, raw: json }
  return { ok: true, status: r.status, json: n.json }
}

// 流式 chat：直接把上游 SSE 透传（上游本身就是 OpenAI 格式）
export async function chatStream({ modelUrl, apikey, body, signal }) {
  const r = await fetch(modelUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + apikey },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  })
  if (!r.ok || !r.body) return { ok: false, status: r.status, message: `HTTP ${r.status}` }
  return { ok: true, status: r.status, stream: r.body }
}

/** 模型表按 tokenRatio 升序（倍率越低越省） */
export function sortByRatio(list) {
  return [...(list || [])].sort((a, b) => {
    const ra = Number(a.tokenRatio)
    const rb = Number(b.tokenRatio)
    const va = Number.isFinite(ra) ? ra : Number.MAX_VALUE
    const vb = Number.isFinite(rb) ? rb : Number.MAX_VALUE
    return va - vb
  })
}

/** 倍率字符串："×0.12" */
export function ratioLabel(m) {
  const r = Number(m && m.tokenRatio)
  return Number.isFinite(r) ? `×${r}` : ""
}
