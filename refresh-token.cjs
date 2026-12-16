// Pull fasdk_token from the mCloud app's mmkv via adb and refresh config.json
// usage: node refresh-token.cjs [adbSerial]
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const HERE = __dirname
const serial = process.argv[2] || process.env.ADB_SERIAL || '127.0.0.1:5557'
function adb(args) { return execFileSync('adb', ['-s', serial, 'shell'].concat(args), { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }) }
const dir = '/data/data/com.chinamobile.mcloud/files/mmkv'
const listing = adb(['ls', dir])
const phone = (listing.split(/\s+/).find(x => /^\d{11}$/.test(x)) || '').trim()
if (!phone) throw new Error('phone (mmkv dir name) not found')
const out = adb(['strings', dir + '/com.chinamobile.mcloud'])
const lines = out.split(/\r?\n/)
let tok = ''
for (let i = 0; i < lines.length; i++) if (lines[i].trim() === 'fasdk_token' && lines[i + 1]) tok = lines[i + 1].trim()
if (!tok || !tok.includes('|')) throw new Error('fasdk_token not found')
const auth = 'Basic ' + Buffer.from('mobile:' + phone + ':' + tok).toString('base64')
const cfgPath = path.join(HERE, 'config.json')
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
cfg.authorization = auth
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 1))
console.log('refreshed config.json: phone=' + phone + ' token=' + tok.slice(0, 16) + '...')
