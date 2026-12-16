// 本地「网站登录」：手机号 → 滑块（自动解）→ 短信验证码 → 保存凭据
// usage: node login.mjs [port]   默认 http://127.0.0.1:8799
import http from "node:http"
import { writeFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createDecipheriv } from "node:crypto"
import { getCaptcha, puzzleCode, checkSms } from "./lib/captcha.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.argv[2] || process.env.MCLOUD_LOGIN_PORT || 8799)
const PUZZLE_KEY = Buffer.from("CREATPUZZLE03F9A", "utf8")

function solvePuzzleLeft(puzzleLeft) {
  const b = Buffer.from(puzzleLeft, "base64")
  const d = createDecipheriv("aes-128-cbc", PUZZLE_KEY, b.subarray(0, 16))
  return Number(Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8"))
}

const PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>mCloud 登录</title>
<style>
 body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#0f172a,#1e293b 60%,#312e81);font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#e2e8f0}
 .card{width:380px;padding:28px;border-radius:18px;background:rgba(15,23,42,.75);border:1px solid rgba(148,163,184,.25);box-shadow:0 20px 60px rgba(0,0,0,.45);backdrop-filter:blur(12px)}
 h1{margin:0 0 4px;font-size:20px}
 .sub{color:#94a3b8;font-size:12px;margin-bottom:18px}
 label{display:block;font-size:12px;color:#94a3b8;margin:14px 0 6px}
 input{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid rgba(148,163,184,.35);background:rgba(2,6,23,.6);color:#e2e8f0;outline:none}
 input:focus{border-color:#818cf8;box-shadow:0 0 0 3px rgba(129,140,248,.15)}
 button{width:100%;margin-top:16px;padding:11px;border:0;border-radius:10px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-weight:600;cursor:pointer}
 button:disabled{opacity:.5;cursor:default}
 #msg{margin-top:14px;font-size:13px;color:#a5b4fc;min-height:20px;word-break:break-all}
 .ok{color:#34d399!important}.err{color:#f87171!important}
</style>
<div class="card">
 <h1>mCloud 登录</h1>
 <div class="sub">手机号 → 滑块自动解 → 短信验证码</div>
 <label>手机号</label><input id="phone" placeholder="11 位手机号" inputmode="numeric">
 <button id="send">发送验证码</button>
 <label>短信验证码</label><input id="code" placeholder="6 位数字" inputmode="numeric">
 <button id="verify">验证并保存</button>
 <div id="msg"></div>
</div>
<script>
const $=id=>document.getElementById(id), msg=$('msg')
const say=(t,cls)=>{msg.className=cls||'';msg.textContent=t}
$('send').onclick=async()=>{
 $('send').disabled=true; say('获取滑块并发送…')
 try{ const r=await fetch('/api/send',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone:$('phone').value.trim()})}); const j=await r.json(); say(j.message||JSON.stringify(j), j.ok?'ok':'err') }
 catch(e){ say('请求失败: '+e.message,'err') } finally{ $('send').disabled=false }
}
$('verify').onclick=async()=>{
 $('verify').disabled=true; say('校验中…')
 try{ const r=await fetch('/api/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone:$('phone').value.trim(),code:$('code').value.trim()})}); const j=await r.json(); say(j.message||JSON.stringify(j), j.ok?'ok':'err') }
 catch(e){ say('请求失败: '+e.message,'err') } finally{ $('verify').disabled=false }
}
</script></html>`

const readBody = (req) => new Promise((res, rej) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => res(Buffer.concat(c).toString("utf8"))); req.on("error", rej) })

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
      if (!d || !d.puzzleLeft) return send(502, { ok: false, message: "取滑块失败: " + JSON.stringify(cap.json).slice(0, 200) })
      const offset = solvePuzzleLeft(d.puzzleLeft)
      // 用解出的偏移直接走明文接口（避免响应加密）
      const D = "1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00||02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|"
      const body = { phoneNumber: phone, reqType: "3", mode: "0", clientType: "414", random: String(Date.now()), puzzleVerfycode: puzzleCode(offset) }
      const r = await fetch("https://user-njs.yun.139.com/user/sms/getSmsCode", { method: "POST", headers: { "content-type": "application/json;charset=UTF-8", "x-yun-client-info": D, "x-deviceinfo": D, "user-agent": "okhttp/4.12.0" }, body: JSON.stringify(body) })
      const j = await r.json()
      return send(200, { ok: !!j.success, message: j.success ? `验证码已发送（偏移 ${offset}）` : `${j.message || "发送失败"} (${j.code || ""})`, raw: j })
    }
    if (req.method === "POST" && req.url === "/api/verify") {
      const { phone, code } = JSON.parse((await readBody(req)) || "{}")
      if (!/^1\d{10}$/.test(phone || "") || !/^\d{4,8}$/.test(code || "")) return send(400, { ok: false, message: "手机号或验证码格式不对" })
      const r = await checkSms(phone, code, "", {})
      const j = r.json || {}
      if (j.success && j.data) {
        const token = j.data.token || ""
        const cred = { authorization: "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64"), deviceId: "", userId: j.data.sessionID || "", raw: j.data }
        writeFileSync(join(HERE, "mcloud.json"), JSON.stringify(cred, null, 1))
        return send(200, { ok: true, message: "验证成功，已写入 mcloud.json", data: j.data })
      }
      return send(200, { ok: false, message: `${j.message || "验证失败"} (${j.code || ""})`, raw: j })
    }
    send(404, { ok: false, message: "not found" })
  } catch (e) {
    send(500, { ok: false, message: String((e && e.message) || e) })
  }
})
server.listen(PORT, "127.0.0.1", () => console.log(`mCloud 登录页: http://127.0.0.1:${PORT}`))
