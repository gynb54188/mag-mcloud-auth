// OpenCode provider plugin: China Mobile Cloud Disk (mCloud) AI assistant
// (ai.yun.139.com) as an OpenAI-compatible provider, using the app account's
// Basic token (mobile:<phone>:<fasdk_token>).
//
// Exports one OpenCode 1.x plugin function (see opencode.mjs). The plugin
// registers the provider, lists the models, and serves every chat request by
// talking the mCloud AI WebSocket protocol (wss://ai.yun.139.com/ws/agent/chat).
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { exec } from "node:child_process"
import { sendSmsCode, verifySmsCode } from "./lib/sms-login.mjs"

const ID = "mag-mcloud"
const REALM = "移动云盘 AI"
const HOST = "ai.yun.139.com"
const MODELS = JSON.parse(readFileSync(new URL("./models.json", import.meta.url), "utf8"))

export function modelsOf() {
  const out = {}
  for (const m of MODELS) out[m.code] = { name: m.name || m.code, limit: { context: m.lengthLimit || 40000, output: 8192 } }
  return out
}

function contentOf(c) {
  if (c == null) return ""
  if (typeof c === "string") return c
  if (Array.isArray(c)) return c.map((x) => (typeof x === "string" ? x : (x && (x.text ?? x.content)) || "")).join("")
  if (typeof c === "object") return c.text ?? c.content ?? ""
  return String(c)
}

function buildPrompt(messages) {
  const msgs = (messages || []).map((m) => ({ role: m.role || "user", content: contentOf(m.content) }))
  if (msgs.length === 1) return msgs[0].content
  const sys = msgs.filter((m) => m.role === "system").map((m) => m.content).join("\n")
  const rest = msgs.filter((m) => m.role !== "system")
  let s = ""
  if (sys) s += "系统指令：" + sys + "\n\n"
  s += "以下为对话历史：\n"
  for (const m of rest) s += (m.role === "assistant" ? "助手" : "用户") + "：" + m.content + "\n"
  const last = rest[rest.length - 1]
  if (last && last.role === "assistant") s += "请继续。"
  return s
}

function resolveModel(name) {
  if (!name) return "jiutian"
  const byCode = MODELS.find((m) => m.code === name)
  if (byCode) return byCode.code
  const low = String(name).toLowerCase()
  const byName = MODELS.find((m) => (m.name || "").toLowerCase() === low)
  if (byName) return byName.code
  const byPart = MODELS.find((m) => (m.name || "").toLowerCase().includes(low) || low.includes((m.name || "").toLowerCase()))
  return byPart ? byPart.code : name
}

// ---- credential sources -------------------------------------------------
function readConfigFile() {
  const paths = [
    process.env.MCLOUD_CONFIG,
    join(homedir(), ".config", "opencode", "mcloud.json"),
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
  if (typeof auth === "object") raw = auth.key ?? auth.access ?? auth.token ?? auth.authorization ?? null
  if (typeof raw !== "string" || !raw.trim()) return null
  const s = raw.trim()
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s)
      if (j.authorization) return j
    } catch {}
  }
  if (s.startsWith("Basic ")) return { authorization: s, deviceId: process.env.MCLOUD_DEVICE_ID || "" }
  return null
}

// ---- upstream chat (WebSocket) -----------------------------------------
function chatWS(cred, prompt, modelCode, onDelta) {
  return new Promise((resolve, reject) => {
    const dev = cred.deviceId || ""
    const url = `wss://${HOST}/ws/agent/chat?sourceChannel=101&token=${encodeURIComponent(cred.authorization)}&deviceId=${encodeURIComponent(dev)}`
    let ws
    try {
      ws = new WebSocket(url)
    } catch (e) {
      return reject(e)
    }
    let full = ""
    let finalText = null
    let done = false
    const timer = setTimeout(() => {
      if (!done) {
        done = true
        try { ws.close() } catch {}
        resolve(finalText ?? full)
      }
    }, 120000)
    const finish = (err) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { ws.close() } catch {}
      if (err) reject(err)
      else resolve(finalText ?? full)
    }
    ws.onopen = () => {
      const payload = {
        type: "req",
        header: {
          xYunVersion: "v1",
          xYunAppChannel: "101",
          xYunClientInfo: `1||1|13.4.2|HUAWEI|DCO-AL00|${dev}||android 12|||||`,
          xYunTid: "h5-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now(),
        },
        method: "chat.send",
        params: {
          sessionId: "",
          agentType: "lingxi",
          agentId: "lingxi",
          message: prompt,
          quickCommandKey: "",
          modelCode,
          requestTime: Date.now(),
          versionInfo: { h5Version: "3.6.0", pcVersion: "", clientType: "1", clientVersion: "13.4.2" },
          extra: { enableForceNetworkSearch: true, enableModelThinking: false },
          deviceId: dev,
        },
      }
      ws.send(JSON.stringify(payload))
    }
    ws.onerror = (e) => finish(new Error("mCloud ws error " + (e && e.message ? e.message : "")))
    ws.onclose = () => { if (!done) finish(null) }
    ws.onmessage = (ev) => {
      const raw = String(ev.data)
      if (!raw || raw[0] !== "{") return
      let j
      try { j = JSON.parse(raw) } catch { return }
      if (j.type !== "res" || j.event !== "agent" || !j.payload) return
      const p = j.payload
      if (p.stream === "assistant" && Array.isArray(p.blocks)) {
        for (const b of p.blocks) {
          if (b.blockType !== "content") continue
          if (b.phase === "update" && b.deltaContent && typeof b.deltaContent.content === "string") {
            full += b.deltaContent.content
            if (onDelta) onDelta(b.deltaContent.content)
          } else if (b.phase === "final" && typeof b.fullContent === "string") {
            finalText = b.fullContent
          }
        }
      }
      if (p.stream === "lifecycle" && p.phase === "final") finish(null)
    }
  })
}

const jsonResponse = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } })

// ---- credential check ---------------------------------------------------
// 登录时先校验一次：调用 ai.yun.139.com 的 config/get，token 无效直接报错，
// 避免「随便填一个 key 也显示已登录」。
const verified = new Map()
async function verifyCred(cred) {
  if (!cred || !cred.authorization) return false
  const key = cred.authorization
  if (verified.has(key)) return verified.get(key)
  const dev = cred.deviceId || ""
  const clientInfo = `1||1|13.4.2|HUAWEI|DCO-AL00|${dev}||android 12|||||`
  let ok = false
  try {
    const r = await fetch(`https://${HOST}/api/outer/assistant/config/get`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: cred.authorization,
        "x-yun-api-version": "v1",
        "x-yun-app-channel": "101",
        "x-yun-client-info": clientInfo,
      },
      body: JSON.stringify({ userId: cred.userId || "", sourceChannel: "101" }),
      signal: AbortSignal.timeout(15000),
    })
    const j = await r.json().catch(() => null)
    ok = !!(j && (j.success === true || j.code === "0000"))
  } catch {
    ok = false
  }
  verified.set(key, ok)
  return ok
}
// ---- the OpenCode 1.x plugin -------------------------------------------
export function makePlugin() {
  return async ({ client } = {}) => {
    return {
      // register the provider in the host's config
      config: async (config) => {
        config.provider ??= {}
        const was = config.provider[ID] ?? {}
        config.provider[ID] = {
          name: REALM,
          npm: "@ai-sdk/openai-compatible",
          api: `https://${HOST}/v1`,
          ...was,
          models: { ...modelsOf(), ...(was.models ?? {}) },
        }
      },

      provider: {
        id: ID,
        async models(provider) {
          return provider?.models ?? modelsOf()
        },
      },

      auth: {
        provider: ID,
        // the model list is static (from the app's config/get response)
        methods: [
          {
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
              const sent = await sendSmsCode(phone)
              if (!sent.ok) throw new Error(sent.message || "验证码发送失败")
              return {
                url: "",
                instructions: "验证码已发送，请在下方输入短信验证码。",
                method: "code",
                async callback(code) {
                  const r = await verifySmsCode(phone, String(code || "").trim())
                  if (!r.ok) return { type: "failed", error: r.message || "登录失败" }
                  const cred = r.cred
                  if (!(await verifyCred(cred))) return { type: "failed", error: "登录成功但 AI 校验失败：短信登录 token 与云盘 AI 凭据不一致" }
                  return { type: "success", ...cred, access: JSON.stringify(cred), refresh: "", expires: 0, credential: cred, accountId: phone }
                },
              }
            },
          },
        ],
        async loader(getAuth) {
          const cred = credOfAuth(await getAuth()) ?? readConfigFile()
          if (!cred || !cred.authorization) return {}
          if (!(await verifyCred(cred))) return {}
          return {
            baseURL: `https://${HOST}/v1`,
            apiKey: "mcloud",
            async fetch(input, init = {}) {
              const req0 = input instanceof Request ? input : null
              let body = init.body ?? (req0 ? await req0.text() : undefined)
              if (body instanceof ArrayBuffer) body = new TextDecoder().decode(body)
              else if (ArrayBuffer.isView(body)) body = new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
              const url = req0 ? req0.url : input instanceof URL ? input.href : String(input)
              const path = (() => { try { return new URL(url).pathname } catch { return url } })()

              if (path.endsWith("/models")) {
                return jsonResponse({
                  object: "list",
                  data: MODELS.map((m) => ({ id: m.code, object: "model", created: 0, owned_by: ID, name: m.name })),
                })
              }
              if (!path.endsWith("/chat/completions")) return jsonResponse({ error: { message: "only /v1/chat/completions is served" } }, 404)

              let req
              try { req = JSON.parse(body) } catch { return jsonResponse({ error: { message: "invalid JSON body" } }, 400) }
              if (!Array.isArray(req.messages)) return jsonResponse({ error: { message: "messages[] required" } }, 400)
              const prompt = buildPrompt(req.messages)
              const modelCode = resolveModel(req.model)
              const id = "chatcmpl-" + randomUUID()
              const created = Math.floor(Date.now() / 1000)

              if (req.stream) {
                const encoder = new TextEncoder()
                const stream = new ReadableStream({
                  async start(controller) {
                    const send = (o) => controller.enqueue(encoder.encode("data: " + JSON.stringify(o) + "\n\n"))
                    let sent = false
                    try {
                      const text = await chatWS(cred, prompt, modelCode, (delta) => {
                        sent = true
                        send({ id, object: "chat.completion.chunk", created, model: req.model || modelCode, choices: [{ index: 0, delta: { content: delta }, finish_reason: null }] })
                      })
                      if (!sent && text) send({ id, object: "chat.completion.chunk", created, model: req.model || modelCode, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })
                      send({ id, object: "chat.completion.chunk", created, model: req.model || modelCode, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })
                      controller.enqueue(encoder.encode("data: [DONE]\n\n"))
                    } catch (e) {
                      send({ error: { message: String((e && e.message) || e), type: "upstream_error" } })
                      controller.enqueue(encoder.encode("data: [DONE]\n\n"))
                    } finally {
                      controller.close()
                    }
                  },
                })
                return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" } })
              }

              try {
                const text = await chatWS(cred, prompt, modelCode, null)
                return jsonResponse({
                  id, object: "chat.completion", created, model: req.model || modelCode,
                  choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
                  usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
                })
              } catch (e) {
                return jsonResponse({ error: { message: String((e && e.message) || e), type: "upstream_error" } }, 502)
              }
            },
          }
        },
      },
    }
  }
}

export const McloudAuthPlugin = makePlugin()
