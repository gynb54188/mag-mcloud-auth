// 一键登录：从已连接的 Android 设备（模拟器/真机）里读取已登录 App 的凭据
// 不需要抓包、不需要手输 token
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"

const PKG = "com.chinamobile.mcloud"
const MMKV_DIR = `/data/data/${PKG}/files/mmkv`
const MMKV_FILE = `${MMKV_DIR}/${PKG}`

function adbCandidates() {
  const list = []
  if (process.env.ADB) list.push(process.env.ADB)
  list.push("adb")
  const guesses = [
    "D:/AndroidSDK/platform-tools/adb.exe",
    "C:/AndroidSDK/platform-tools/adb.exe",
    "C:/platform-tools/adb.exe",
    process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}/Android/Sdk/platform-tools/adb.exe` : null,
    process.env.USERPROFILE ? `${process.env.USERPROFILE}/AppData/Local/Android/Sdk/platform-tools/adb.exe` : null,
  ].filter(Boolean)
  for (const g of guesses) if (existsSync(g)) list.push(g)
  return list
}

function run(adb, args, timeout = 20000) {
  return execFileSync(adb, args, { encoding: "utf8", timeout, maxBuffer: 32 * 1024 * 1024 })
}

// 找到可用的 adb + 已连接设备
export function findDevice() {
  for (const adb of adbCandidates()) {
    try {
      const out = run(adb, ["devices"])
      const lines = out.split(/\r?\n/).slice(1).filter((l) => l.includes("\tdevice"))
      if (!lines.length) continue
      const serial = lines[0].split("\t")[0].trim()
      return { adb, serial }
    } catch {}
  }
  return null
}

// 从设备读取 phone + fasdk_token
export function readCredFromDevice({ adb, serial } = {}) {
  const dev = adb && serial ? { adb, serial } : findDevice()
  if (!dev) return { ok: false, message: "没有找到已连接的设备（请确认模拟器已启动且 adb 可用）" }
  const sh = (args) => run(dev.adb, ["-s", dev.serial, "shell", ...args])

  let listing = ""
  try {
    listing = sh(["ls", MMKV_DIR])
  } catch {
    return { ok: false, message: "读取 App 数据失败（设备需 root 或为可调试模拟器）" }
  }
  const phone = (listing.split(/\s+/).find((x) => /^\d{11}$/.test(x)) || "").trim()
  if (!phone) return { ok: false, message: "设备上没找到已登录的云盘账号" }

  let dump = ""
  try {
    dump = sh(["strings", MMKV_FILE])
  } catch {
    return { ok: false, message: "读取 token 失败" }
  }
  const lines = dump.split(/\r?\n/)
  let token = ""
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === "fasdk_token" && lines[i + 1]) token = lines[i + 1].trim()
  }
  if (!token || !token.includes("|")) return { ok: false, message: "没找到 fasdk_token，请在 App 里登录一次" }

  // deviceId（可选，用于 x-yun-client-info）
  let deviceId = ""
  try {
    const prefs = sh(["cat", `/data/data/${PKG}/shared_prefs/${PKG}_preferences.xml`])
    const m = prefs.match(/<string name="[^"]*device[^"]*">([0-9A-Fa-f]{16,})<\/string>/)
    if (m) deviceId = m[1]
  } catch {}

  return {
    ok: true,
    phone,
    deviceId,
    authorization: "Basic " + Buffer.from(`mobile:${phone}:${token}`).toString("base64"),
  }
}
