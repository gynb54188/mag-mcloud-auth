// 本地登录服务：手机号 → 滑块（自动解）→ 短信验证码 → 凭据
import http from "node:http"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { createDecipheriv, createHash, randomBytes } from "node:crypto"
import { getCaptcha, puzzleCode, checkSms } from "./captcha.mjs"

const PUZZLE_KEY = Buffer.from("CREATPUZZLE03F9A", "utf8")

export function solvePuzzleLeft(puzzleLeft) {
  const b = Buffer.from(puzzleLeft, "base64")
  const d = createDecipheriv("aes-128-cbc", PUZZLE_KEY, b.subarray(0, 16))
  return Number(Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8"))
}

export function newDeviceId() {
  return randomBytes(16).toString("hex").toUpperCase()
}

const PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>移动云盘 AI · 登录</title>
<style>
 body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(120% 120% at 0% 0%,#1e1b4b,#0f172a 55%,#020617);font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#e2e8f0}
 .card{width:392px;padding:30px;border-radius:20px;background:rgba(15,23,42,.72);border:1px solid rgba(148,163,184,.22);box-shadow:0 24px 70px rgba(0,0,0,.55);backdrop-filter:blur(14px)}
 h1{margin:0;font-size:20px;letter-spacing:.5px}
 .sub{color:#94a3b8;font-size:12px;margin:6px 0 20px}
 label{display:block;font-size:12px;color:#94a3b8;margin:16px 0 6px}
 input{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:11px;border:1px solid rgba(148,163,184,.32);background:rgba(2,6,23,.65);color:#e2e8f0;outline:none;transition:.15s}
 input:focus{border-color:#818cf8;box-shadow:0 0 0 3px rgba(129,140,248,.16)}
 button{width:100%;margin-top:16px;padding:12px;border:0;border-radius:11px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-weight:600;cursor:pointer;transition:.15s}
 button:hover{filter:brightness(1.08)} button:disabled{opacity:.45;cursor:default}
 #msg{margin-top:14px;font-size:13px;color:#a5b4fc;min-height:20px;word-break:break-all}
 .ok{color:#34d399!important}.err{color:#f87171!important}
 .foot{margin-top:18px;font-size:11px;color:#64748b}
</style>
<div class="card">
 <h1>移动云盘 AI</h1>
 <div class="sub">手机号 → 滑块自动解 → 短信验证码，不依赖抓包</div>
 <label>手机号</label><input id="phone" placeholder="11 位手机号" inputmode="numeric" autocomplete="tel">
 <button id="send">发送验证码</button>
 <label>短信验证码</label><input id="code" placeholder="短信里的验证码" inputmode="numeric" autocomplete="one-time-code">
 <button id="verify">验证并保存</button>
 <div id="msg"></div>
 <div class="foot">凭据只写本机 mcloud.json / OpenCode auth 存储</div>
</div>
<script>
const $=id=>document.getElementById(id), msg=$('msg')
const say=(t,c)=>{msg.className=c||'';msg.textContent=t}
$('send').onclick=async()=>{
 $('send').disabled=true; say('获取滑块并发送…')
 try{const r=await fetch('/api/send',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone:$('phone').value.trim()})})
  const j=await r.json(); say(j.message||JSON.stringify(j), j.ok?'ok':'err')
 }catch(e){say('请求失败: '+e.message,'err')}finally{$('send').disabled=false}
}
$('verify').onclick=async()=>{
 $('verify').disabled=true; say('校验中…')
 try{const r=await fetch('/api/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone:$('phone').value.trim(),code:$('code').value.trim()})})
  const j=await r.json(); say(j.message||JSON.stringify(j), j.ok?'ok':'err')
 }catch(e){say('请求失败: '+e.message,'err')}finally{$('verify').disabled=false}
}
</script></html>`

const readBody = (req) => new Promise((res, rej) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => res(Buffer.concat(c).toString("utf8"))); req.on("error", rej) })

export function startLoginServer({ port = 8799, savePath } = {}) {
  const lastRandom = new Map()
  let done
  const waitCred = new Promise((res) => (done = res))
  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(obj)) }
    try {
      if (req.method === "GET" && (req.url === "/" || req.url.startsWith("/?"))) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(PAGE)
      }
      if (req.method === "POST" && req.url === "/api/send") {
        const { phone } = JSON.parse((await readBody(req)) || "{}")
        if (!/^1\d{10}$/.test(phone || "")) return send(400, { ok: false, message: "手机号格式不对" })
        const cap = await getCaptcha(phone, {})
        const d = cap.json && cap.json.data
        if (!d || !d.puzzleLeft) return send(502, { ok: false, message: "取滑块失败: " + JSON.stringify(cap.json).slice(0, 160) })
        const offset = solvePuzzleLeft(d.puzzleLeft)
        const D = "1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00||02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|"
        const random = String(Date.now())
        lastRandom.set(phone, random)
        const body = { phoneNumber: phone, reqType: "3", mode: "0", clientType: "414", random, puzzleVerfycode: puzzleCode(offset) }
        const r = await fetch("https://user-njs.yun.139.com/user/sms/getSmsCode", { method: "POST", headers: { "content-type": "application/json;charset=UTF-8", "x-yun-client-info": D, "x-deviceinfo": D, "user-agent": "okhttp/4.12.0" }, body: JSON.stringify(body) })
        const j = await r.json()
        return send(200, { ok: !!j.success, message: j.success ? "验证码已发送" : `${j.message || "发送失败"} (${j.code || ""})`, raw: j })
      }
      if (req.method === "POST" && req.url === "/api/verify") {
        const { phone, code } = JSON.parse((await readBody(req)) || "{}")
        if (!/^1\d{10}$/.test(phone || "") || !/^\d{4,8}$/.test(code || "")) return send(400, { ok: false, message: "手机号或验证码格式不对" })
        const md5 = (x) => createHash("md5").update(String(x)).digest("hex")
        const rnd = lastRandom.get(phone) || ""
        // 服务端把「短信验证码」读 secinfo 字段；具体是否要 MD5/拼接未知，按候选逐个试
        const candidates = [
          ["raw", code],
          ["md5(code)", md5(code)],
          ["md5(phone+code)", md5(phone + code)],
          ["md5(code+phone)", md5(code + phone)],
          ["md5(phone+code+random)", md5(phone + code + rnd)],
          ["md5(random+phone+code)", md5(rnd + phone + code)],
        ]
        let last = {}
        for (const [name, secinfo] of candidates) {
          const r = await checkSms(phone, secinfo, "", {})
          const j = r.json || {}
          last = j
          if (j.success && j.data) {
            const token = j.data.token || ""
            const cred = { authorization: "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64"), deviceId: newDeviceId(), userId: j.data.sessionID || "", phone, raw: j.data }
            if (savePath) writeFileSync(savePath, JSON.stringify(cred, null, 1))
            done(cred)
            return send(200, { ok: true, message: `登录成功（${name}），已保存凭据`, data: j.data })
          }
          if (j.code === "9441") continue // 验证码不正确 → 换下一种编码
          break
        }
        return send(200, { ok: false, message: `${last.message || "验证失败"} (${last.code || ""})`, raw: last })
      }
      send(404, { ok: false, message: "not found" })
    } catch (e) {
      send(500, { ok: false, message: String((e && e.message) || e) })
    }
  })
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve({ port: server.address().port, url: `http://127.0.0.1:${server.address().port}`, waitCred, close: () => server.close() }))
  })
}
