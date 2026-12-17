# Changelog

## 1.9.0 —— 短信登录真正打通

**根因**：`permission/login` 返回两个票，之前取错了。

| 字段 | 格式 | 换 AI key |
|---|---|---|
| `token` | 40~280 字符 base64（2FA 票据）| `01000003 令牌失效` |
| `authToken` | `lfNtFMuM\|1\|RCS\|1800070556630\|kjVdEifD...` | `0000` 成功，拿到 key + 11 个模型 |

AI 网关只认 `authToken` 这种 RCS 票（和 App 里的 `fasdk_token` 同一格式）。
`loginBySms` 现在优先取 `authToken`，并把 `isRcs`、`twoFactor`、`deviceid`、
`expiretime` 一并返回。

实测：

```
loginBySms('497234')      -> ok，authToken = lfNtFMuM|1|RCS|1800070556630|...
                          userDomainId = 1124041092294604570
apikey/get + pc: 前缀      -> 0000 请求成功，key j8V0PtvzV9Z1，11 个模型
chat/completions          -> 200 "好的"
usage                     -> 176****8975 | 1,154 / 500,000 tokens
```


## 1.8.0

- **改成半开源**：`lib/` 下的明文协议模块（captcha / aas-login / web-login / cookie-parse /
  mcloud-api / quota / user-info / icon）编译成单文件后用 AES-256-GCM 加密，存为
  `lib/core.enc`；运行时由 `lib/core.mjs` 解密加载。仓库和 npm 包里只有 `core.mjs` + `core.enc`，
  明文源码移到 `private/`（已加进 `.gitignore`）。
- 插件骨架仍然明文：`index.mjs` 的 config / provider / auth 接线、`models.json` 都可以直接改。
- 额度面板去掉「倍率最低的 5 个模型」那一行，只留 AI tokens 用量与剩余；
  倍率仍在模型名里（`qwen3.8-Flash（×0.12）`）。
- README 首页简介重写，去掉 AI 腔。


## 1.7.0

- 加插件图标：`lib/icon.mjs` 导出 `auth.icon`（SVG data URI，834 字节）
  蓝底圆角 + 白云 + 上传箭头，和其他插件一样在列表里显示图标。


## 1.6.0

**模型倍率（tokenRatio）全链路可见，方便挑最省的那个。**

- 倍率来源：`POST https://ai.yun.139.com/api/llm/apikey/get` 的
  `data.modelList[].tokenRatio`（无需额外接口）
- 模型名直接带倍率并按倍率升序：`qwen3.8-Flash（×0.12）` …
  `GLM-5.2（×8.9）`
- 额度面板新增一栏「倍率最低的 5 个模型」，直接列出最省的组合
- 登录后把实时模型表落盘到 `~/.config/magpie/mcloud-models.json`，
  下次 `config` 阶段（还没登录）也能显示带倍率的模型名
- `models.json` 用实时数据重建（11 个模型，按倍率升序）

实测倍率表：

| 倍率 | 模型 |
|---|---|
| ×0.12 | qwen3.8-Flash |
| ×0.28 | Seed-2.0-Mini |
| ×0.43 | qwen3.5-Plus |
| ×0.84 | qwen3.7-Plus |
| ×0.96 | Seed-2.0-Lite |
| ×1.18 | qwen3.6-Plus |
| ×1.22 | DeepSeek-V4.1-Flash |
| ×2.12 | DeepSeek-V4-Pro |
| ×3.18 | qwen3.8-Max |
| ×4.98 | GLM-5.3 |
| ×8.9 | GLM-5.2 |


## 1.5.1

- 修「粘贴要输入两次」：`authorize` 返回补上 `accountId`（掩码手机号）。
  magpie 靠它建账号条目，缺了会认为没登录成功、反复要求重新粘贴。
- 缓存命中路径同样补 `accountId`。
- 同步安装目录（之前安装副本停留在 0.9.0，导致所有修复在界面上看不到效果）。


## 1.5.0

**短信验证码登录打通到「能真正换出 token」的那一步。**

- 找到网页版真正的登录接口：
  `POST https://yun.139.com/orchestration/auth-rebuild/permission/v1.0/login`
  body `{ encryptMsg: AES128ECB({dycPwd, loginStyle:"passSMS", ifOpenAccount:0,
  verType:1, clientEnv:"3", setCookie:0, account}), clientId:"10701",
  autoLogin:false, returnToken:true }`
  → `data.token` / `data.userDomainId`（之前一直取不到 token，是因为只调了 checkSmsCode，
  它只校验码不下发票据）
- 修 `x-deviceinfo` 头导致登录接口返回 `9103 输入参数不合法`：该接口不能带这个头，
  发短信/滑块接口仍需要
- 面板短信流程改为：`getSmsCode`（滑块+random）→ `permission/login`（passSMS）→
  自动补 userDomainId → 换 llm key → 落盘缓存
- 实测：错码返回 `9441 验证码不正确`（说明字段与加密全对，只剩短信额度）


## 1.4.0

- **凭据本地缓存**：登录成功写入 `~/.config/magpie/mcloud-cred.json`。
  再次弹窗时输入框留空直接点登录即可复用，不必重复粘贴整段 cookie。
  缓存里剔除 `savedAt`，保证 `key` 稳定（宿主不会误判成换了账号）。
- **额度显示**：新增 `auth.usage(getAuth)` 钩子，取 `RHR135`（AI tokens）
  - `POST https://ypqy.mcloud.139.com/isbo2/openApi/queryAvailableBenefitV2`
    body `{"account":{"userDomainId":""}}`
  - 窗口一：`AI tokens（本月）` 显示 `已用 / 总量`，`used` 为百分比
  - 窗口二：`剩余额度`（text/aside）
  - `user` 用掩码手机号 `176****5326`
- 实测：`29,263 / 500,000 tokens`，`剩余 470,737 tokens`，chat 200


## 1.3.1

**修「the sign-in failed」**：magpie 的 `credentialOf()` 第一行就是
`if (!r || r.type !== "success") throw new Error("the sign-in failed")`。
`type:"api"` 的 `authorize` 也必须返回 `{type:"success", key:...}`，之前返回 `{type:"api", ...}`
被当成失败——所以粘贴 cookie 明明解析成功却一直报错。

- `authorize` 返回改为 `{ type: "success", key: JSON.stringify(cred), metadata }`
- 用 magpie 的完整凭据往返（authorize → access → authOfValue → loader → chat）实测通过


## 1.3.0

- 短信登录**不再跳转任何网页**：`authorize` 返回 `url: ""`，只在面板内填验证码
- 「粘贴 cookie」方法**去掉手机号输入**（`prompts` 只剩 `credential`），手机号自动识别：
  - 从 Basic 串里解（`mobile:<手机号>:<token>`）
  - 从 cookie 的 `phn` 字段（base64）解
  - 从文本里任意 11 位手机号兜底
- 解析支持：整段 cookie、url 编码的 cookie、DevTools 表格行（Tab 分隔）、只粘 base64 段、App token
- 实测：只粘 cookie（不给手机号）→ 登录成功 → chat 200


## 1.2.0

**登录方式精简为两条，去掉 CDP 浏览器与 root 依赖。**

- 删除「浏览器登录（CDP 拉 Chrome/Edge）」：依赖本机浏览器路径与调试端口，跨平台不可靠
- 删除「读模拟器/真机 App 凭据」：需要 root，普通用户用不上
- 「粘贴 cookie 或 Basic 凭据」改为自动解析（`lib/cookie-parse.mjs`）：
  - 整段 cookie（含 `authorization=`）→ 自动取出并解出手机号
  - `Basic ...` 串 → 直接使用
  - 裸 token + 手机号 → 自动拼成 Basic
  - 无法识别时给出明确格式提示
- 短信登录 `authorize` 现在返回 `url: https://yun.139.com/w/#/login`，
  宿主会提供在手机默认浏览器打开的入口；验证码仍在面板内填写
- 实测：粘贴 Basic / 粘贴 cookie 均能登录并 chat 200


## 1.1.0

**网页版短信登录链路完整打通（纯 Node，无浏览器）。**

- 新增 `lib/web-login.mjs`，复刻 yun.139.com/w 的加密握手：
  1. `POST /orchestration/auth-rebuild/key/v1.0/getRsaPublicKey`（需 `mcloud-sign`）→ 1024 位 RSA 公钥
  2. `AESKey` = 16 位随机串；`SECRET = RSA_PKCS1(AESKey, pub)`
  3. 每个请求带 `mcloud-sign: "<时间>,<16位随机>,<签名>"`，签名为
     `md5( md5(base64(sortedJson)) + md5(ts + ":" + random) )`（已用真实样本对拍通过）
  4. `POST /user/verfycode {account,type:2}` → 滑块；`puzzleLeft` 用
     AES-128-CBC(key `CREATPUZZLE03F9A`, iv=前缀) 解出偏移
  5. `POST /user/sms/getSmsCode {account,reqType:"3",mode:0,random,puzzleVerfycode}`
  6. `POST /user/sms/checkSmsCode {phoneNumber,reqType:"3",random,secinfo:<验证码>}`
- 面板内短信登录优先走这条，失败再退回 AAS tellin
- 实测：握手/签名/滑块/发短信全通（今日额度用尽返回 200059508），验证码字段名已确认（错码返回 9441）


## 1.0.0

**登录方式重排，无需 root 也能用。**

- 新增首选「浏览器登录（手机号 + 短信验证码）」：`lib/browser-login.mjs`
  - 开本机 Chrome/Edge（CDP `--remote-debugging-port`），用户在窗口里正常登录移动云
  - 轮询 `Storage.getCookies` 收割 `yun.139.com` 的 `authorization` cookie（即 `Basic mobile:<手机号>:<token>`）
  - 不需要 root、不需要 adb、不需要抓包；实测能起浏览器、连 CDP、读 cookie、超时清理
- 「从已登录的 App 自动读取」标注为需 root
- 保留手动填 Basic token


## 0.9.1

- 短信登录若拿不到票据（`verifyDyncPasswd` 只校验码，token 在后续 `commonLogin`），
  自动回退到「从已登录的 App 自动读取」，不再只报错
- 错误文案改为可操作提示


## 0.9.0

- 新增**零输入登录**：`移动云盘 AI（从已登录的 App 自动读取）`
  - 用 adb 从模拟器/真机的 mmkv 直接读 `fasdk_token` + 手机号，无需抓包、无需手输
  - 自动补 `userDomainId`，并用 `apikey/get` 验证凭据
- 三种登录方式并存：adb 自动读取 / 手机号+短信 / 手动填 Basic token
- 实测：adb 读取 → 换 llm key → chat 200（含 usage）


## 0.8.0

**改用真实 OpenAI 兼容接口，不再做 WebSocket 转换。**

- `POST https://ai.yun.139.com/api/llm/apikey/get`（`Authorization: Basic mobile:<手机号>:<token>`，
  `x-yun-api-version: v1`，body `{"channelId":"102001"}`）
  → `data.apikey` / `data.modelUrl` / `data.modelList[]`（含 tokenRatio 倍率）
- `POST {modelUrl}`（`Authorization: Bearer <apikey>`）→ 标准 OpenAI `chat/completions`，支持 `stream`
- 实测：非流式返回含 `usage`；流式为标准 SSE 且以 `[DONE]` 结束；`/models` 返回账号实际可用模型
- 新增 `lib/mcloud-api.mjs`（key 换取 + chat + 错误规整），`index.mjs` 直接透传，删除 WS 翻译层
- 保留两条登录方式：面板内「手机号 + 短信验证码」（AAS tellin）与「手动填 Basic token」

## 0.7.0

- 修 `getUser` 报「用户手机号格式错误」：body 现在带 `{"phoneNumber": <从 token 解出>}`，
  `userDomainId` 自动补齐因此真正生效（实测空/错 userId 都能通过 AI 校验）
- `sendCode` 60 秒内复用上次结果，`200050437` / `200059508` 给出中文提示，不再把原始错误抛到面板
- `verifyDyncPasswd.do` 容错解析 token 字段，取不到 token 时把原始响应带进错误里便于定位

## 0.6.0

- 登录后自动补 `userDomainId`：`user/getUser`（同一 Basic token）→ `userDomainId`，
  再 `ai.yun.139.com/api/outer/assistant/config/get` 校验
- `verifyCred` 遇到 `10030317 userId 不一致` 会自动用 token 反查并重试，不再报「登录成功但 AI 校验失败」
- 实测：空/错误 userId 的凭据现在能通过校验并正常聊天；错误 token 返回「令牌失效，请重新登录」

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
