// mCloud AI (ai.yun.139.com) -> OpenAI-compatible local proxy
// usage: node mcloud-ai-proxy.mjs   (reads config.json / models.json next to it)
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

const HERE = dirname(fileURLToPath(import.meta.url))
const CFG = JSON.parse(readFileSync(process.env.MCLOUD_CONFIG || join(HERE, 'config.json'), 'utf8'))
const MODELS = JSON.parse(readFileSync(join(HERE, 'models.json'), 'utf8'))
const HOST = CFG.host || 'ai.yun.139.com'
const DEVICE = CFG.deviceId
const AUTH = CFG.authorization
const PORT = CFG.port || 8787
const CLIENT_INFO = CFG.clientInfo || ('1||1|13.4.2|HUAWEI|DCO-AL00|' + DEVICE + '||android 12|||||')

function contentOf(c) {
  if (c == null) return ''
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(x => (typeof x === 'string' ? x : (x && (x.text ?? x.content)) || '')).join('')
  if (typeof c === 'object') return c.text ?? c.content ?? ''
  return String(c)
}

function buildPrompt(messages) {
  const msgs = (messages || []).map(m => ({ role: m.role || 'user', content: contentOf(m.content) }))
  if (msgs.length === 1) return msgs[0].content
  const sys = msgs.filter(m => m.role === 'system').map(m => m.content).join('\n')
  const rest = msgs.filter(m => m.role !== 'system')
  let s = ''
  if (sys) s += '系统指令：' + sys + '\n\n'
  s += '以下为对话历史：\n'
  for (const m of rest) s += (m.role === 'assistant' ? '助手' : '用户') + '：' + m.content + '\n'
  const last = rest[rest.length - 1]
  if (last && last.role === 'assistant') s += '请继续。'
  return s
}

function resolveModel(name) {
  if (!name) return CFG.defaultModel || 'jiutian'
  const byCode = MODELS.find(m => m.code === name)
  if (byCode) return byCode.code
  const low = String(name).toLowerCase()
  const byName = MODELS.find(m => (m.name || '').toLowerCase() === low)
  if (byName) return byName.code
  const byPart = MODELS.find(m => (m.name || '').toLowerCase().includes(low) || low.includes((m.name || '').toLowerCase()))
  if (byPart) return byPart.code
  return name
}

function chatWS(prompt, modelCode, onDelta) {
  return new Promise((resolve, reject) => {
    const url = `wss://${HOST}/ws/agent/chat?sourceChannel=101&token=${encodeURIComponent(AUTH)}&deviceId=${encodeURIComponent(DEVICE)}`
    let ws
    try { ws = new WebSocket(url) } catch (e) { return reject(e) }
    let full = ''
    let finalText = null
    let done = false
    const timer = setTimeout(() => { if (!done) { done = true; try { ws.close() } catch (e) {} resolve(finalText ?? full) } }, 120000)
    const finish = (err) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { ws.close() } catch (e) {}
      if (err) reject(err); else resolve(finalText ?? full)
    }
    ws.onopen = () => {
      const tid = 'h5-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now()
      const payload = {
        type: 'req',
        header: { xYunVersion: 'v1', xYunAppChannel: '101', xYunClientInfo: CLIENT_INFO, xYunTid: tid },
        method: 'chat.send',
        params: {
          sessionId: '', agentType: 'lingxi', agentId: 'lingxi', message: prompt,
          quickCommandKey: '', modelCode, requestTime: Date.now(),
          versionInfo: { h5Version: '3.6.0', pcVersion: '', clientType: '1', clientVersion: '13.4.2' },
          extra: { enableForceNetworkSearch: true, enableModelThinking: false },
          deviceId: DEVICE,
        },
      }
      ws.send(JSON.stringify(payload))
    }
    ws.onerror = (e) => { finish(new Error('ws error ' + (e && e.message ? e.message : ''))) }
    ws.onclose = () => { if (!done) finish(null) }
    ws.onmessage = (ev) => {
      const raw = String(ev.data)
      if (!raw || raw[0] !== '{') return
      let j
      try { j = JSON.parse(raw) } catch (e) { return }
      if (j.type !== 'res' || j.event !== 'agent' || !j.payload) return
      const p = j.payload
      if (p.stream === 'assistant' && Array.isArray(p.blocks)) {
        for (const b of p.blocks) {
          if (b.blockType !== 'content') continue
          if (b.phase === 'update' && b.deltaContent && typeof b.deltaContent.content === 'string') {
            full += b.deltaContent.content
            if (onDelta) onDelta(b.deltaContent.content)
          } else if (b.phase === 'final' && typeof b.fullContent === 'string') {
            finalText = b.fullContent
          }
        }
      }
      if (p.stream === 'lifecycle' && p.phase === 'final') finish(null)
    }
  })
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost')
    if (req.method === 'GET' && u.pathname === '/v1/models') {
      const data = MODELS.map(m => ({ id: m.code, object: 'model', created: 0, owned_by: 'mcloud-ai', name: m.name, lengthLimit: m.lengthLimit }))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ object: 'list', data }))
    }
    if (req.method === 'GET' && (u.pathname === '/health' || u.pathname === '/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ ok: true, host: HOST, models: MODELS.length }))
    }
    if (req.method === 'POST' && (u.pathname === '/v1/chat/completions' || u.pathname === '/chat/completions')) {
      const body = JSON.parse((await readBody(req)) || '{}')
      const prompt = buildPrompt(body.messages)
      const modelCode = resolveModel(body.model)
      const id = 'chatcmpl-' + randomUUID()
      const created = Math.floor(Date.now() / 1000)
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
        const send = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n')
        let sentAny = false
        try {
          const text = await chatWS(prompt, modelCode, (delta) => {
            sentAny = true
            send({ id, object: 'chat.completion.chunk', created, model: body.model || modelCode, choices: [{ index: 0, delta: { content: delta }, finish_reason: null }] })
          })
          if (!sentAny && text) send({ id, object: 'chat.completion.chunk', created, model: body.model || modelCode, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })
          send({ id, object: 'chat.completion.chunk', created, model: body.model || modelCode, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
          res.write('data: [DONE]\n\n')
          res.end()
        } catch (e) {
          send({ error: { message: String(e && e.message || e), type: 'upstream_error' } })
          res.write('data: [DONE]\n\n')
          res.end()
        }
        return
      }
      try {
        const text = await chatWS(prompt, modelCode, null)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ id, object: 'chat.completion', created, model: body.model || modelCode, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }))
      } catch (e) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: String(e && e.message || e), type: 'upstream_error' } }))
      }
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: String(e && e.message || e) }))
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log('mcloud-ai-proxy listening on http://127.0.0.1:' + PORT + ' host=' + HOST + ' models=' + MODELS.length)
})
