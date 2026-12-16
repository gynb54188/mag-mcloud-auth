// 浏览器登录（不需要 root）：开本机 Edge/Chrome（CDP），用户在窗口里用手机号+短信登录，
// 我们从浏览器 cookie 里收割 authorization（即 Basic mobile:<手机号>:<token>）。
// 与 @jianmu-plugins/opencode-mclaw-auth 的 browser.mjs 同一思路，纯 Node 无第三方依赖。
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"
import { tmpdir } from "node:os"

const LOGIN_URL = "https://yun.139.com/"
const CDP_PORT = 9222 + Math.floor(Math.random() * 200)

function browserCandidates() {
  const out = []
  if (process.env.MCLOUD_BROWSER) out.push(process.env.MCLOUD_BROWSER)
  const win = [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ]
  const mac = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
  const linux = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/microsoft-edge"]
  for (const p of [...win, ...mac, ...linux]) if (existsSync(p)) out.push(p)
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function cdp(wsUrl, method, params = {}, sessionId) {
  const { WebSocket } = globalThis
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    const id = Math.floor(Math.random() * 1e9)
    const timer = setTimeout(() => { try { ws.close() } catch {} ; reject(new Error("CDP timeout: " + method)) }, 15000)
    ws.onopen = () => {
      const msg = { id, method, params }
      if (sessionId) msg.sessionId = sessionId
      ws.send(JSON.stringify(msg))
    }
    ws.onmessage = (ev) => {
      let j
      try { j = JSON.parse(String(ev.data)) } catch { return }
      if (j.id !== id) return
      clearTimeout(timer)
      try { ws.close() } catch {}
      if (j.error) reject(new Error(j.error.message || "CDP error"))
      else resolve(j.result)
    }
    ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP socket error")) }
  })
}

// 用凭据换一次 llm key，验证它真的能用（顺带确认账号可用）
async function probeLlmKey(authorization) {
  try {
    const r = await fetch("https://ai.yun.139.com/api/llm/apikey/get", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization,
        "x-yun-api-version": "v1",
        "x-yun-app-channel": "101",
      },
      body: JSON.stringify({ channelId: "102001" }),
      signal: AbortSignal.timeout(15000),
    })
    const j = await r.json().catch(() => null)
    return !!(j && j.success === true && j.data && j.data.apikey)
  } catch {
    return false
  }
}

async function waitJson(url, tries = 60, gap = 500) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (r.ok) return await r.json()
    } catch {}
    await sleep(gap)
  }
  throw new Error("浏览器调试端口未就绪")
}

/**
 * 打开浏览器让用户完成移动云登录，收割 authorization cookie。
 * @returns {Promise<{authorization:string, expiresMs:number, close:()=>Promise<void>}>}
 */
export async function browserLogin({ deadlineMs = 600000, onProgress } = {}) {
  const exe = browserCandidates()[0]
  if (!exe) throw new Error("没找到 Chrome/Edge，可设置环境变量 MCLOUD_BROWSER 指向浏览器路径")

  const profile = join(tmpdir(), "mcloud-login-" + Date.now())
  mkdirSync(profile, { recursive: true })

  const child = spawn(exe, [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
    LOGIN_URL,
  ], { detached: false, stdio: "ignore" })

  const close = async () => {
    try { child.kill() } catch {}
    await sleep(500)
    try { rmSync(profile, { recursive: true, force: true }) } catch {}
  }

  try {
    const ver = await waitJson(`http://127.0.0.1:${CDP_PORT}/json/version`)
    const wsUrl = ver.webSocketDebuggerUrl
    onProgress?.("浏览器已打开，请在窗口里用手机号 + 短信验证码登录移动云盘")

    const deadline = Date.now() + deadlineMs
    let lastNote = 0
    for (;;) {
      if (Date.now() > deadline) throw new Error("登录超时（10 分钟内没检测到登录完成）")
      const { cookies = [] } = await cdp(wsUrl, "Storage.getCookies").catch(() => ({}))
      // 网页登录后 .yun.139.com 上的 authorization cookie 就是 Basic 票
      const hit = cookies.find((c) => c && c.name === "authorization" && /(^|\.)yun\.139\.com$/i.test(String(c.domain || "")) && c.value)
      if (hit) {
        const auth = String(hit.value)
        // 必须是 Basic mobile:/pc: 形式，且能用它换到 llm key 才算真登录成功
        if (/^Basic\s+/i.test(auth)) {
          const ok = await probeLlmKey(auth)
          if (ok) {
            return {
              authorization: auth,
              expiresMs: Number.isFinite(hit.expires) && hit.expires > 0 ? hit.expires * 1000 : 0,
              close,
            }
          }
          onProgress?.("检测到登录凭据，但换取 AI key 失败，请确认账号已开通云盘 AI")
        }
      }
      if (Date.now() - lastNote > 20000) {
        lastNote = Date.now()
        onProgress?.("等待登录中…（在浏览器窗口里完成手机号登录）")
      }
      await sleep(1500)
    }
  } catch (e) {
    await close()
    throw e
  }
}

/** 从 Basic 串里取手机号 */
export function phoneOfBasic(auth) {
  try {
    const raw = Buffer.from(String(auth).replace(/^Basic\s+/i, ""), "base64").toString("utf8")
    const parts = raw.split(":")
    if (parts.length >= 2 && /^\d{5,15}$/.test(parts[1])) return parts[1]
  } catch {}
  return ""
}
