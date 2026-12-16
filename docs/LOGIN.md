# 登录细节（滑块 + 短信验证码）

来源：`https://yun.139.com/fe/captcha/captcha.js`（抓包 + 反混淆），以及 `user-njs.yun.139.com/user` 接口实测。

## 1. 滑块验证码

- `POST https://user-njs.yun.139.com/user/verfycode`，body `{"account":"<手机号>","type":2}`（明文）
- 返回 `data`：`picture`（底图 base64 PNG）、`puzzle`（拼图块）、`picWidth`、`picHeight`、`puzzleWidth`、`picType`、`puzzleLeft`
- `puzzleLeft` 是**加密后的正确偏移**：

```
base64( iv(16B) || AES-128-CBC( String(offset), key="CREATPUZZLE03F9A", iv ) )
```

用 Node 解开：

```js
const K = Buffer.from("CREATPUZZLE03F9A", "utf8")
const b = Buffer.from(puzzleLeft, "base64")
const d = createDecipheriv("aes-128-cbc", K, b.subarray(0, 16))
const offset = Buffer.concat([d.update(b.subarray(16)), d.final()]).toString() // "328"
```

## 2. 发短信

- `POST https://user-njs.yun.139.com/user/sms/getSmsCode`
- body（明文即可，带上 `puzzleVerfycode`）：

```json
{"phoneNumber":"...","reqType":"3","mode":"0","clientType":"414","random":"<时间戳>","puzzleVerfycode":"<上面同样的 AES 格式，明文=offset>"}
```

- `puzzleVerfycode` 与 `puzzleLeft` 同一套 AES-128-CBC（key `CREATPUZZLE03F9A`，base64(iv||cipher)）
- 成功：`{"success":true,"code":"0000","message":"请求成功","data":{"remainGetTimes":6,...}}`
- 未过滑块：`{"success":false,"code":"200059554","message":"请先获取滑块拼图验证码","data":{"captchaType":2}}`
- 注意：若请求头带 `hcy-cool-flag: 1`，请求/响应体会被另一套 AES-256-CBC（key `h7DLzCTAjn+altjy2a9E9FSt7AC6pmx1`）加解密；登录页走明文接口避开这一步。

## 3. 校验短信验证码

- `POST https://user-njs.yun.139.com/user/sms/checkSmsCode`
- body `{"phoneNumber":"...","recordID":"","reqType":"3","secinfo":""}`
- 成功时 `data` 里带 `token` / `sessionID` / `expiretime`；`login.mjs` 会把 `Basic base64(mobile:<手机号>:<token>)` 写入 `mcloud.json`

## 4. 与 AI 的关系

云盘 AI（`ai.yun.139.com`）用的是 App 的 `Authorization: Basic base64(mobile:<手机号>:<fasdk_token>)`。
短信登录返回的 `token` 与 `fasdk_token` 是否等价尚未验证；若不一致，仍需用 App 内 mmkv 的 `fasdk_token`（`refresh-token.cjs`）。
