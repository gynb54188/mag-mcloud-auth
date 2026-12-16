# Changelog

## 0.5.0

- 登录链路换成 App 真正用的 AAS tellin 通道（`aas.caiyun.feixin.10086.cn/tellin`）：
  - `getDyncPasswd.do`（XML，带滑块 `puzzleVerfycode`）发短信
  - `verifyDyncPasswd.do`（验证码放 `secinfo`）→ `token` / `sessionID` / `expiretime`
- 面板内完成：`prompts` 只问手机号，`authorize` 返回 `{url:"", method:"code", callback}`
- 实测：`getDyncPasswd.do` 返回 `<return>0</return><desc>请求成功</desc>`（短信发出）；
  重复请求返回 `200050437 please retry after 50 seconds`（频率限制，说明链路正确）

## 0.4.0

- 登录改成**面板内完成**（照 loomy 的做法）：`prompts` 只问手机号，`authorize` 直接发短信，
  返回 `{ url: "", instructions, method: "code", callback }`，宿主在面板里显示验证码输入框
- 不再打开任何网页（`login.mjs` 仅作为命令行备用）
- `lib/sms-login.mjs`：`sendSmsCode()` / `verifySmsCode()`，滑块自动解 + 验证码放 `secinfo`

## 0.2.0

- 新增 `login.mjs`：本地登录页（`http://127.0.0.1:8799`），手机号 → 滑块验证码（`puzzleLeft` 解密自动对齐）→ 短信验证码 → 写入 `mcloud.json`
- 新增 `lib/captcha.mjs`：`verfycode` / `sms/getSmsCode` / `sms/checkSmsCode` 与两套 AES 细节
- 插件 `auth.methods` 保留 `api` 方式；登录完成后凭据可直接被 `auth.loader` 读取

## 0.1.0

- 初始版本：OpenCode provider 插件（`mcloud`），28 个模型，WebSocket `chat.send` 转 OpenAI 兼容 `fetch`
- `opencode2.mjs`：OpenCode 2.x 适配层
- 附带 CLI：`mcloud-ai-proxy.mjs`、`refresh-token.cjs`、`signin.cjs`、`query-points.cjs`
