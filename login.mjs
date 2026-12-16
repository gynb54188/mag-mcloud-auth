// 本地登录页 CLI：node login.mjs [port]
import { startLoginServer } from "./lib/login-server.mjs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { exec } from "node:child_process"

const HERE = dirname(fileURLToPath(import.meta.url))
const port = Number(process.argv[2] || process.env.MCLOUD_LOGIN_PORT || 8799)
const srv = await startLoginServer({ port, savePath: join(HERE, "mcloud.json") })
console.log(`移动云盘 AI 登录页: ${srv.url}`)
if (process.platform === "win32") exec(`start "" "${srv.url}"`)
srv.waitCred.then((cred) => {
  console.log("登录成功，凭据已写入 mcloud.json")
  console.log("authorization:", cred.authorization.slice(0, 24) + "...", "deviceId:", cred.deviceId.slice(0, 8))
  setTimeout(() => { srv.close(); process.exit(0) }, 800)
})
