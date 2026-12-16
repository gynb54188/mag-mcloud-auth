// OpenCode / Magpie provider plugin: 移动云盘 AI
//
// 真实接口（实测）：
//   POST https://ai.yun.139.com/api/llm/apikey/get   Authorization: Basic mobile:<手机号>:<token>
//        body {"channelId":"102001"} → data.apikey / data.modelUrl / data.modelList[]
//   POST data.modelUrl                                Authorization: Bearer <apikey>
//        body 标准 OpenAI chat/completions（支持 stream）→ 标准 OpenAI 响应
//
// 登录：面板内手机号 + 短信验证码（AAS tellin 通道），拿到的 token 即 App 的 fasdk_token。
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { sendCode, verifyCode } from "./lib/aas-login.mjs"
import { openSession, sendSmsViaWeb, checkSmsViaWeb } from "./lib/web-login.mjs"
import { fetchUserInfo, verifyAiCred } from "./lib/user-info.mjs"
import { fetchLlmKey, chatOnce, chatStream, normalizeChat } from "./lib/mcloud-api.mjs"
import { findDevice, readCredFromDevice } from "./lib/adb-token.mjs"
import { browserLogin, phoneOfBasic } from "./lib/browser-login.mjs"

const ID = "mag-mcloud"
const REALM = "移动云盘 AI"
const HOST = "ai.yun.139.com"
const FALLBACK_MODELS = JSON.parse(readFileSync(new URL("./models.json", import.meta.url), "utf8"))

function modelsOf(list) {
  const out = {}
  const src = Array.isArray(list) && list.length ? list : FALLBACK_MODELS
  for (const m of src) {
    const code = m.modelCode || m.code
    if (!code) continue
    out[code] = {
      name: m.modelName || m.name || code,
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
          models: { ...modelsOf(null), ...(was.models ?? {}) },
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
        methods: [
          {
            // 不需要 root、不需要抓包：开浏览器用手机号+短信登录，收割 cookie
            type: "oauth",
            label: "移动云盘 AI（浏览器登录，推荐｜无需 root）",
            async authorize() {
              const r = await browserLogin({ deadlineMs: 600000 })
              try {
                const cred = { authorization: r.authorization, deviceId: "", phone: phoneOfBasic(r.authorization) }
                const u = await fetchUserInfo(cred.authorization, cred.deviceId)
                if (u.ok && u.userDomainId) cred.userId = u.userDomainId
                const k = await fetchLlmKey(cred)
                if (!k.ok) throw new Error(`凭据无效：${k.message || "无法换取 llm key"}`)
                return { type: "oauth", access: JSON.stringify(cred), refresh: "", expires: r.expiresMs || 0, credential: cred, accountId: cred.phone || REALM, metadata: { name: REALM } }
              } finally {
                await r.close()
              }
            },
          },
          {
            // 已 root 的模拟器/真机：直接读 mmkv
            type: "api",
            label: "移动云盘 AI（读模拟器/真机 App 凭据，需 root）",
            async authorize() {
              const c = readCredFromDevice()
              if (!c.ok) throw new Error(c.message || "读取设备凭据失败")
              const cred = { authorization: c.authorization, deviceId: c.deviceId || "", phone: c.phone }
              const u = await fetchUserInfo(cred.authorization, cred.deviceId)
              if (u.ok && u.userDomainId) cred.userId = u.userDomainId
              const k = await fetchLlmKey(cred)
              if (!k.ok) throw new Error(`凭据无效：${k.message || "无法换取 llm key"}`)
              return { type: "api", key: JSON.stringify(cred), metadata: { name: REALM, phone: c.phone } }
            },
          },
          {
            type: "oauth",
            label: "移动云盘 AI（面板内短信验证码，实验性）",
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
              // 走网页通道（RSA+AES 握手 + mcloud-sign），失败再退回 AAS tellin
              let session = null
              let sent
              try {
                session = await openSession()
                sent = await sendSmsViaWeb(phone, session)
              } catch (e) {
                sent = { ok: false, message: String((e && e.message) || e) }
              }
              if (!sent.ok) {
                const fallback = await sendCode(phone)
                if (fallback.ok) sent = fallback
              }
              if (!sent.ok) throw new Error(sent.message || "验证码发送失败")
              return {
                url: "",
                instructions: "验证码已发送，请在下方输入短信验证码。",
                method: "code",
                async callback(code) {
                  const entered = String(code || "").trim()
                  let r = { ok: false }
                  if (session) {
                    const w = await checkSmsViaWeb(phone, entered, session)
                    if (w.ok && w.token) {
                      const cred0 = {
                        authorization: "Basic " + Buffer.from(`mobile:${phone}:${w.token}`).toString("base64"),
                        deviceId: "",
                        phone,
                      }
                      r = { ok: true, cred: cred0 }
                    } else {
                      r = { ok: false, message: w.message }
                    }
                  }
                  if (!r.ok) r = await verifyCode(phone, entered)
                  if (!r.ok) {
                    // 短信校验通过但拿不到票据：自动回退到设备读取
                    if (r.needAdb) {
                      const c = readCredFromDevice()
                      if (c.ok) {
                        const cred = { authorization: c.authorization, deviceId: c.deviceId || "", phone: c.phone }
                        const u = await fetchUserInfo(cred.authorization, cred.deviceId)
                        if (u.ok && u.userDomainId) cred.userId = u.userDomainId
                        const k = await fetchLlmKey(cred)
                        if (k.ok) {
                          return { type: "success", ...cred, access: JSON.stringify(cred), refresh: "", expires: 0, credential: cred, accountId: phone }
                        }
                      }
                    }
                    return { type: "failed", error: r.message || "登录失败" }
                  }
                  const cred = r.cred
                  const u = await fetchUserInfo(cred.authorization, cred.deviceId)
                  if (u.ok && u.userDomainId) cred.userId = u.userDomainId
                  const v = await verifyAiCred(cred)
                  if (!v.ok) return { type: "failed", error: `AI 校验失败：${v.message || "未知"}` }
                  if (v.userId) cred.userId = v.userId
                  return { type: "success", ...cred, access: JSON.stringify(cred), refresh: "", expires: 0, credential: cred, accountId: phone }
                },
              }
            },
          },
          {
            type: "api",
            label: "移动云盘 AI（手动粘贴 Basic token）",
            prompts: [
              { type: "text", key: "authorization", message: "authorization（Basic ...）" },
              { type: "text", key: "deviceId", message: "deviceId" },
            ],
            async authorize(input) {
              const cred = credOfAuth(input)
              if (!cred) throw new Error("请填写 authorization 与 deviceId")
              const u = await fetchUserInfo(cred.authorization, cred.deviceId)
              if (u.ok && u.userDomainId) cred.userId = u.userDomainId
              const v = await verifyAiCred(cred)
              if (!v.ok) throw new Error(`校验失败：${v.message || "未知"}`)
              if (v.userId) cred.userId = v.userId
              return { type: "api", key: JSON.stringify(cred), metadata: { name: REALM } }
            },
          },
        ],

        async loader(getAuth) {
          const cred = credOfAuth(await getAuth()) ?? readConfigFile()
          if (!cred || !cred.authorization) return {}

          const key = await llmKeyOf(cred)
          if (!key.ok) return {}
          if (key.models && key.models.length) modelList = key.models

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
