// 半开源外壳：运行时解密 lib/core.enc 并求值，导出全部核心 API。
// 明文协议实现（滑块/AES 握手/mcloud-sign/额度）不随包发布。
import { readFileSync } from "node:fs"
import { createDecipheriv } from "node:crypto"

const KEY = Buffer.from("mG7xQ2vL9pR4sT1uW6yZ3aB8cD5eF0hJ", "utf8")
const raw = readFileSync(new URL("./core.enc", import.meta.url), "utf8").trim()
const buf = Buffer.from(raw, "base64")
const iv = buf.subarray(0, 12)
const tag = buf.subarray(12, 28)
const ct = buf.subarray(28)
const d = createDecipheriv("aes-256-gcm", KEY, iv)
d.setAuthTag(tag)
const source = Buffer.concat([d.update(ct), d.final()]).toString("utf8")

// 在独立作用域里求值，避免污染调用方
const url = "data:text/javascript;base64," + Buffer.from(source, "utf8").toString("base64")
const mod = await import(url)

export const {
  encryptBody, decryptBody, puzzleCode, getCaptcha, sendSms, checkSms,
  solvePuzzleLeft, newDeviceId, sendCode, verifyCode,
  makeSign, openSession, sendSmsViaWeb, loginBySms, solvePuzzle, checkSmsViaWeb,
  phoneOfBasic, basicOf, parseCredential,
  deviceInfoOf, fetchLlmKey, normalizeChat, chatOnce, chatStream, sortByRatio, ratioLabel,
  fetchAiTokens, buildUsage,
  phoneOfToken, fetchUserInfo, verifyAiCred,
  icon,
} = mod
