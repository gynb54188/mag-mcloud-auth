// Daily sign-in (AI豆) for mCloud 云朵中心 — uses signin-ctx.json captured from the app's webview
const fs = require('fs'), path = require('path')
const HERE = __dirname
const ctx = JSON.parse(fs.readFileSync(path.join(HERE, 'signin-ctx.json'), 'utf8'))
const ck = ctx.cookie.replace(/,\s+(?=[A-Za-z0-9_\-.]+=)/g, '; ')
const jwt = (ck.match(/jwtToken=([^;]+)/) || [])[1] || ''
const H = { 'cookie': ck, 'user-agent': ctx.ua, 'referer': ctx.referer, 'x-requested-with': 'com.chinamobile.mcloud', 'jwttoken': jwt, 'isdeviceid': 'true', 'activityid': 'sign_in_3', 'appversion': '13.4.2.0' }
const BASE = 'https://m.mcloud.139.com/ycloud/signin'
async function get(u) { const r = await fetch(BASE + u, { headers: H }); const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, status: r.status } } }
async function post(u, body) { const r = await fetch(BASE + u, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, H), body: JSON.stringify(body) }); const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, status: r.status } } }
;(async () => {
  let j = await get('/page/infoV3?client=app')
  if (j.code === 90001) { console.log('未登录(90001): signin-ctx.json 过期，需要在 App 里重新打开一次“云朵中心”并更新该文件'); process.exit(1) }
  let r = j.result || {}
  console.log('AI豆余额 total=' + r.total + ' | 今日签到 signCount=' + r.signCount + ' monthDays=' + r.monthDays + ' signInPoints=' + r.signInPoints + ' toReceive=' + r.toReceive)
  const s = await get('/page/startSignIn?client=app&deviceId=' + encodeURIComponent(ctx.deviceId))
  const sr = s.result || {}
  console.log('startSignIn: todaySignIn=' + sr.todaySignIn + ' signCount=' + sr.signCount + ' signInPoints=' + sr.signInPoints)
  const rc = await post('/page/receiveV3', { client: 'app', cloudId: ctx.cloudId || 550, cloudType: ctx.cloudType || 3, deviceId: ctx.deviceId })
  console.log('receiveV3:', JSON.stringify(rc).slice(0, 160))
  j = await get('/page/infoV3?client=app'); r = j.result || {}
  console.log('after: total=' + r.total + ' signCount=' + r.signCount)
})()
