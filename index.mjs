// OpenCode / Magpie provider plugin: 移动云盘 AI
//
// 真实接口（实测）：
//   POST https://ai.yun.139.com/api/llm/apikey/get   Authorization: Basic mobile:<手机号>:<token>
//        body {"channelId":"102001"} → data.apikey / data.modelUrl / data.modelList[]
//   POST data.modelUrl                                Authorization: Bearer <apikey>
//        body 标准 OpenAI chat/completions（支持 stream）→ 标准 OpenAI 响应
//
// 登录：面板内手机号 + 短信验证码（AAS tellin 通道），拿到的 token 即 App 的 fasdk_token。
import { readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { sendCode, verifyCode } from "./lib/aas-login.mjs"
import { openSession, sendSmsViaWeb, checkSmsViaWeb, loginBySms } from "./lib/web-login.mjs"
import { parseCredential, basicOf, phoneOfBasic } from "./lib/cookie-parse.mjs"
import { fetchAiTokens, buildUsage } from "./lib/quota.mjs"
import { icon } from "./lib/icon.mjs"
import { fetchUserInfo, verifyAiCred } from "./lib/user-info.mjs"
import { fetchLlmKey, chatOnce, chatStream, normalizeChat, sortByRatio, ratioLabel } from "./lib/mcloud-api.mjs"

const ID = "mag-mcloud"
const REALM = "移动云盘 AI"
const HOST = "ai.yun.139.com"
const FALLBACK_MODELS = JSON.parse(readFileSync(new URL("./models.json", import.meta.url), "utf8"))
const MODELS_CACHE = join(homedir(), ".config", "magpie", "mcloud-models.json")

// config 阶段拿不到账号时用磁盘缓存（登录后写入的实时模型表，含倍率）
function cachedModels() {
  try {
    const j = JSON.parse(readFileSync(MODELS_CACHE, "utf8"))
    if (Array.isArray(j) && j.length) return j
  } catch {}
  return null
}

function saveModels(list) {
  try {
    if (Array.isArray(list) && list.length) writeFileSync(MODELS_CACHE, JSON.stringify(list, null, 2), "utf8")
  } catch {}
}

function modelsOf(list) {
  const out = {}
  const src = Array.isArray(list) && list.length ? list : FALLBACK_MODELS
  // 按倍率升序，名字里直接带倍率，方便挑最省的
  for (const m of sortByRatio(src)) {
    const code = m.modelCode || m.code
    if (!code) continue
    const ratio = ratioLabel(m)
    const base = m.modelName || m.name || code
    out[code] = {
      name: ratio ? `${base}（${ratio}）` : base,
      limit: { context: Number(m.lengthLimit) || 40000, output: 8192 },
      ...(m.tokenRatio ? { options: { tokenRatio: String(m.tokenRatio) } } : {}),
    }
  }
  return out
}

// ---- 凭据来源 ------------------------------------------------------------
function readConfigFile() {
  const paths = [
    process.env.MCLOUD_CONFIG,
    join(homedir(), ".config", "opencode", "mcloud.json"),
    join(homedir(), ".config", "magpie", "mcloud.json"),
    join(homedir(), ".config", "magpie", "mcloud-cred.json"),
    process.env.APPDATA ? join(process.env.APPDATA, "opencode", "mcloud.json") : null,
  ].filter(Boolean)
  for (const p of paths) {
    try {
      const j = JSON.parse(readFileSync(p, "utf8"))
      if (j && j.authorization) return j
    } catch {}
  }
  return null
}

// 凭据本地缓存：验证通过后落盘，避免每次重新粘贴整段 cookie
const CRED_FILE = join(homedir(), ".config", "magpie", "mcloud-cred.json")

function saveCred(cred) {
  try {
    writeFileSync(CRED_FILE, JSON.stringify({ ...cred, savedAt: Date.now() }, null, 2), "utf8")
  } catch {}
}

function loadCred() {
  try {
    const j = JSON.parse(readFileSync(CRED_FILE, "utf8"))
    if (j && j.authorization) {
      // savedAt 只是元信息，不能进凭据本体（否则 key 每次都变，宿主以为换了账号）
      const { savedAt, ...cred } = j
      return cred
    }
  } catch {}
  return null
}

function credOfAuth(auth) {
  if (!auth) return null
  let raw = auth
  if (typeof auth === "object") raw = auth.access ?? auth.key ?? auth.token ?? auth.authorization ?? null
  if (typeof raw !== "string" || !raw.trim()) return null
  const s = raw.trim()
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s)
      if (j && j.authorization) return j
    } catch {}
  }
  if (s.startsWith("Basic ")) return { authorization: s, deviceId: process.env.MCLOUD_DEVICE_ID || "" }
  return null
}

// 凭据 → llm key（缓存 10 分钟）
const keyCache = new Map()
async function llmKeyOf(cred) {
  const ck = cred.authorization + "|" + (cred.userId || "")
  const hit = keyCache.get(ck)
  if (hit && Date.now() - hit.at < 600000) return hit.value
  const v = await fetchLlmKey(cred)
  if (v.ok) keyCache.set(ck, { at: Date.now(), value: v })
  return v
}

export function makePlugin() {
  return async () => {
    let modelList = null
    return {
      config: async (config) => {
        config.provider ??= {}
        const was = config.provider[ID] ?? {}
        config.provider[ID] = {
          name: REALM,
          npm: "@ai-sdk/openai-compatible",
          api: `https://${HOST}/api/llm/102001/v1`,
          ...was,
          models: { ...modelsOf(cachedModels()), ...(was.models ?? {}) },
        }
      },

      provider: {
        id: ID,
        async models(provider) {
          return provider?.models ?? modelsOf(modelList)
        },
      },

      auth: {
        provider: ID,
        icon,
        methods: [
          {
            // 面板内短信验证码：发码时可在手机上打开移动云登录页（同一账号），填码即完成
            type: "oauth",
            label: "移动云盘 AI（手机号 + 短信验证码）",
            prompts: [
              {
                type: "text",
                key: "phone",
                message: "中国大陆手机号",
                validate: (v) => (/^1\d{10}$/.test(String(v || "")) ? undefined : "请输入 11 位手机号"),
              },
            ],
            async authorize(inputs) {
              const phone = String(inputs?.phone || "").trim()
              if (!/^1\d{10}$/.test(phone)) throw new Error("手机号格式不正确")
              let session = null
              let sent
              try {
                session = await openSession()
                sent = await sendSmsViaWeb(phone, session)
              } catch (e) {
                sent = { ok: false, message: String((e && e.message) || e) }
              }
              if (!sent.ok) {
                const fb = await sendCode(phone)
                if (fb.ok) sent = fb
              }
              if (!sent.ok) throw new Error(sent.message || "验证码发送失败")
              return {
                // 纯面板内流程：不跳浏览器，验证码就在这里填
                url: "",
                instructions: "验证码已发送，请在下方输入短信验证码。",
                method: "code",
                async callback(code) {
                  const entered = String(code || "").trim()
                  let r = { ok: false }
                  if (session) {
                    // 真正的登录：permission/login + loginStyle=passSMS，token 在这里返回
                    const w = await loginBySms(phone, entered, session)
                    if (w.ok && w.token) {
                      r = { ok: true, cred: { authorization: basicOf(phone, w.token), deviceId: "", phone, userId: w.userDomainId || "" } }
                    } else {
                      r = { ok: false, message: w.message }
                    }
                  }
                  if (!r.ok) r = await verifyCode(phone, entered)
                  if (!r.ok) return { type: "failed", error: r.message || "登录失败" }
                  const cred = r.cred
                  const u = await fetchUserInfo(cred.authorization, cred.deviceId)
                  if (u.ok && u.userDomainId) cred.userId = u.userDomainId
                  const k = await fetchLlmKey(cred)
                  if (!k.ok) return { type: "failed", error: `凭据无效：${k.message || "无法换取 AI key"}` }
                  saveCred(cred)
                  return { type: "success", ...cred, access: JSON.stringify(cred), refresh: "", expires: 0, credential: cred, accountId: phone }
                },
              }
            },
          },
          {
            // 粘贴 cookie / Basic：自动解析，不需要抓包工具
            type: "api",
            label: "移动云盘 AI（粘贴 cookie 或 Basic 凭据）",
            prompts: [
              { type: "text", key: "credential", message: "粘贴浏览器 cookie 或 Basic 凭据（手机号会自动识别）" },
            ],
            async authorize(input) {
              const raw = String(input?.credential || "").trim()
              // 留空 = 复用上次验证通过的凭据
              if (!raw) {
                const cached = loadCred()
                if (cached) {
                  const k = await fetchLlmKey(cached)
                  if (k.ok) {
                    const m = /^1\d{10}$/.test(cached.phone || "") ? `${cached.phone.slice(0, 3)}****${cached.phone.slice(7)}` : (cached.phone || REALM)
                    return { type: "success", key: JSON.stringify(cached), accountId: m, metadata: { name: m, phone: cached.phone } }
                  }
                }
                throw new Error("请粘贴浏览器 cookie 或 Basic 凭据")
              }
              const parsed = parseCredential(raw, input?.phone)
              if (!parsed.ok) throw new Error(parsed.message || "凭据格式不正确")
              const cred = { authorization: parsed.authorization, deviceId: "", phone: parsed.phone }
              const u = await fetchUserInfo(cred.authorization, cred.deviceId)
              if (u.ok && u.userDomainId) cred.userId = u.userDomainId
              const k = await fetchLlmKey(cred)
              if (!k.ok) throw new Error(`凭据无效：${k.message || "无法换取 AI key"}`)
              saveCred(cred)
              const masked = /^1\d{10}$/.test(parsed.phone) ? `${parsed.phone.slice(0, 3)}****${parsed.phone.slice(7)}` : parsed.phone
              // magpie 的 credentialOf 要求 type === "success"（"api" 会被当成失败）；
              // accountId 决定面板上的账号名，缺了会反复要求登录
              return {
                type: "success",
                key: JSON.stringify(cred),
                accountId: masked || REALM,
                metadata: { name: masked || REALM, phone: parsed.phone },
              }
            },
          },
        ],
        // 额度：账号面板显示 AI tokens 用量 + 手机号
        async usage(getAuth) {
          const cred = credOfAuth(await getAuth()) ?? readConfigFile()
          if (!cred || !cred.authorization) {
            return { error: "请先登录移动云盘 AI", windows: [] }
          }
          const phone = cred.phone || phoneOfBasic(cred.authorization) || ""
          const masked = /^1\d{10}$/.test(phone) ? `${phone.slice(0, 3)}****${phone.slice(7)}` : ""
          const tokens = await fetchAiTokens(cred.authorization)
          const usage = buildUsage(tokens, { name: masked })
          if (masked && !usage.user) usage.user = masked
          // 附一张倍率表，直接看出哪个最省
          const key = await llmKeyOf(cred).catch(() => null)
          const models = (key && key.ok && key.models) || cachedModels() || FALLBACK_MODELS
          if (Array.isArray(models) && models.length) {
            const top = sortByRatio(models).slice(0, 5)
            usage.windows.push({
              name: "倍率最低的 5 个模型",
              used: 0,
              text: true,
              aside: true,
              display: top.map((m) => `${m.modelName} ${ratioLabel(m)}`).join(" · "),
            })
          }
          return usage
        },

        async loader(getAuth) {
          const cred = credOfAuth(await getAuth()) ?? readConfigFile()
          if (!cred || !cred.authorization) return {}

          const key = await llmKeyOf(cred)
          if (!key.ok) return {}
          if (key.models && key.models.length) {
            modelList = key.models
            saveModels(key.models)
          }

          return {
            baseURL: `https://${HOST}/api/llm/102001/v1`,
            apiKey: key.apikey,
            async fetch(input, init = {}) {
              const req0 = input instanceof Request ? input : null
              const url = req0 ? req0.url : input instanceof URL ? input.href : String(input)
              const path = (() => { try { return new URL(url).pathname } catch { return url } })()

              if (path.endsWith("/models")) {
                const data = modelsOf(modelList)
                return new Response(
                  JSON.stringify({
                    object: "list",
                    data: Object.entries(data).map(([id, m]) => ({ id, object: "model", created: 0, owned_by: ID, name: m.name })),
                  }),
                  { status: 200, headers: { "content-type": "application/json" } },
                )
              }

              let body = init.body ?? (req0 ? await req0.text() : undefined)
              if (body instanceof ArrayBuffer) body = new TextDecoder().decode(body)
              else if (ArrayBuffer.isView(body)) body = new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))

              let req
              try { req = JSON.parse(body || "{}") } catch { return jsonResponse({ error: { message: "invalid JSON" } }, 400) }

              // 上游就是 OpenAI 兼容接口，原样转发
              const fresh = await llmKeyOf(cred)
              if (!fresh.ok) return jsonResponse({ error: { message: fresh.message } }, 502)
              const target = fresh.modelUrl

              if (req.stream) {
                const s = await chatStream({ modelUrl: target, apikey: fresh.apikey, body: req, signal: init.signal ?? req0?.signal })
                if (!s.ok) return jsonResponse({ error: { message: s.message } }, s.status || 502)
                return new Response(s.stream, {
                  status: 200,
                  headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
                })
              }

              const r = await chatOnce({ modelUrl: target, apikey: fresh.apikey, body: req, signal: init.signal ?? req0?.signal })
              if (!r.ok) return jsonResponse({ error: { message: r.message } }, r.status || 502)
              return jsonResponse(r.json, 200)
            },
          }
        },
      },
    }
  }
}

const jsonResponse = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } })

export const McloudAuthPlugin = makePlugin()
