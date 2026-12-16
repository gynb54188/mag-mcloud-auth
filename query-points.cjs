// Query mCloud AI token quota / monthly consumption / sign-in status
const fs = require('fs'), path = require('path')
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'))
const base = {
  'Content-Type': 'application/json', 'Authorization': cfg.authorization, 'x-yun-api-version': 'v1',
  'x-yun-uni': cfg.userId, 'x-yun-app-channel': '10000023',
  'x-yun-client-info': '1|127.0.0.1|1|13.4.2|HUAWEI|DCO-AL00|' + cfg.deviceId + '|02-00-00-00-00-00|android 12|1440X2560|zh||||000|0|'
}
async function post(url, body) { const r = await fetch(url, { method: 'POST', headers: base, body: JSON.stringify(body || {}) }); return r.json() }
;(async () => {
  let j = await post('https://ypqy.mcloud.139.com/isbo2/openApi/queryAvailableBenefitV2', { account: { userDomainId: cfg.userId }, benefitNo: 'RHR135' })
  const b = (j.userAvailableBenefitList && j.userAvailableBenefitList[0]) || {}
  console.log('AI tokens benefit:', b.benefitValue, 'used=', b.benefitUsed, 'status=', b.benefitStatus, b.benefitDesc)
  j = await post('https://ypqy.mcloud.139.com/isbo2/openApi/queryMonthlyTokenConsumption', { account: { userDomainId: cfg.userId } })
  console.log('monthly consumption:', j.month, 'totalTokens=', j.totalTokens)
})()
