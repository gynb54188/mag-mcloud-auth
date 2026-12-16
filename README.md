# mag-mcloud-auth

[![npm](https://img.shields.io/badge/npm-mag--mcloud--auth-cb3837?logo=npm&logoColor=fff)](https://www.npmjs.com/package/mag-mcloud-auth)
[![node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=fff)](https://nodejs.org)
[![license](https://img.shields.io/badge/license-MIT-3da639)](LICENSE)
[![magpie](https://img.shields.io/badge/magpie-plugin-8b5cf6)](https://github.com/gynb54188/mag-mcloud-auth)

把中国移动云盘的 AI 助手接成 magpie / OpenCode 的供应商。登录一次，11 个模型就能在会话里直接选。

模型名后面直接标着倍率（`qwen3.8-Flash（×0.12）`、`GLM-5.2（×8.9）`），挑哪个省一眼就看出来。面板上还有本月 AI tokens 的用量和剩余。

## 登录

两种都行，都不用 root：

- **手机号 + 短信验证码** —— 面板里输手机号，收到码填进去就完事
- **粘贴 cookie** —— 从浏览器 F12 复制整段 cookie 丢进去，手机号会自动认出来

登录成功后凭据存在 `~/.config/magpie/mcloud-cred.json`，之后再弹窗留空点登录就能复用，不用重复粘贴。

## 关于源码

这个仓库是半开源的：插件骨架（`index.mjs`、`models.json`、hooks 接线）明文可读，接口协议和加解密部分编译后加密放在 `lib/core.enc`，运行时解密加载。想改接线逻辑直接改 `index.mjs` 就行。

---

## ✨ 特性

| | |
|---|---|
| **Provider 插件** | `mag-mcloud`，OpenAI 兼容 `fetch`，支持流式（SSE） |
| **28 个模型** | 九天大模型、DeepSeek-V4.1-Flash、Qwen3.8-Max、GLM-5.3、Kimi-K3、MiniMax-M3 … |
| **短信登录** | `login.mjs` 起本地登录页：手机号 → 滑块（`puzzleLeft` 自动解）→ 短信码 → `mcloud.json` |
| **免抓包** | 登录后可完全脱离 App；也可用 `refresh-token.cjs` 从已登录 App 的 mmkv 取 token |
| **签到 / 额度** | `signin.cjs`（AI豆）、`query-points.cjs`（50 万 AI tokens 权益与月消耗） |
| **双版本兼容** | `opencode.mjs`（1.x / magpie host）＋ `opencode2.mjs`（2.x 适配） |

---

## 🚀 快速开始

```bash
# 1) 登录（起本地网页，手机号 + 短信验证码）
node login.mjs           # http://127.0.0.1:8799

# 2) 装进 OpenCode
npm i -g mag-mcloud-auth
#   或 opencode 配置： { "plugin": ["mag-mcloud-auth"] }
```

登录成功后凭据写到 `mcloud.json`（`authorization` / `deviceId` / `userId`），插件 `auth.loader` 直接读取；
也可以放到 `~/.config/opencode/mcloud.json`（Windows：`%APPDATA%\opencode\mcloud.json`）。

---

## 🧩 插件结构

```text
package.json        name=mag-mcloud-auth   main=./opencode.mjs   exports["."]=./opencode2.mjs
opencode.mjs        export { McloudAuthPlugin }
index.mjs           插件本体：config / provider / auth 三个钩子 + loader -> { baseURL, apiKey, fetch }
opencode2.mjs       OpenCode 2.x 适配层（来自 magpie-community/plugins，MIT）
login.mjs           本地登录页（滑块自动解 + 短信验证码）
lib/captcha.mjs     verfycode / sms/getSmsCode / sms/checkSmsCode 与 AES 细节
docs/LOGIN.md       滑块与短信登录协议
models.json         28 个模型（code / 名称 / 上下文长度）
CHANGELOG.md
```

### 钩子

```js
{
  config(config)              // 注册 config.provider["mag-mcloud"]（npm=@ai-sdk/openai-compatible + models）
  provider: { id, models() }  // 模型列表
  auth: {
    provider,
    methods: [{ type: "api", label, prompts }],
    loader(getAuth)           // -> { baseURL: "https://ai.yun.139.com/v1", apiKey, fetch }
  }
}
```

`fetch` 负责 `GET /v1/models` 与 `POST /v1/chat/completions`：建
`wss://ai.yun.139.com/ws/agent/chat`、发 `chat.send`，把 `deltaContent.content`
转成 SSE `chat.completion.chunk`，`lifecycle.final` 后补 `data: [DONE]`。

---

## 🔐 登录（手机号 + 短信验证码，不抓包）

在 OpenCode / Magpie 的「供应商」里选中 **移动云盘 AI**，点登录（`oauth` 类型，和 Trae 的浏览器登录同型，宿主要等浏览器回调）：

1. 插件自动在 `127.0.0.1` 起一个登录页并打开浏览器
2. 输入手机号 → 发送验证码（滑块由 `puzzleLeft` 解密后自动对齐，无需拖动）
3. 填短信验证码 → 插件用 `sms/checkSmsCode`（验证码放 `secinfo` 字段；服务端回 `9441 验证码不正确` 时会自动换几种编码再试）拿 token，做一次
   `ai.yun.139.com/api/outer/assistant/config/get` 校验
4. 校验通过才写入 OpenCode auth / `mcloud.json`

命令行等价方式：

```bash
node login.mjs     # 打开 http://127.0.0.1:8799
```

滑块协议（实测）：

- `POST https://user-njs.yun.139.com/user/verfycode` `{"account":"<手机号>","type":2}`
- 返回 `picture` / `puzzle` / `picWidth` / `puzzleLeft`
- `puzzleLeft` = `base64(iv(16B) || AES-128-CBC(String(offset), key="CREATPUZZLE03F9A", iv))` → 解出正确偏移
- `POST /user/sms/getSmsCode`（明文 body，带 `puzzleVerfycode`）→ `{"success":true,"code":"0000"}`
- `POST /user/sms/checkSmsCode` → `data.token`

详见 [`docs/LOGIN.md`](docs/LOGIN.md)。

> 说明：短信登录返回的 `token` 与 App 的 `fasdk_token` 是否等价仍在验证；若校验不通过，请用
> `node refresh-token.cjs` 从已登录 App 的 mmkv 取 `fasdk_token`。

## 📡 上游协议

```
wss://ai.yun.139.com/ws/agent/chat?sourceChannel=101&token=<urlencode(Basic ...)>&deviceId=<deviceId>
```

```json
{"type":"req","header":{"xYunVersion":"v1","xYunAppChannel":"101","xYunClientInfo":"...","xYunTid":"..."},
 "method":"chat.send","params":{"sessionId":"","agentType":"lingxi","agentId":"lingxi","message":"...",
 "quickCommandKey":"","modelCode":"jiutian","requestTime":0,
 "versionInfo":{"h5Version":"3.6.0","pcVersion":"","clientType":"1","clientVersion":"13.4.2"},
 "extra":{"enableForceNetworkSearch":true,"enableModelThinking":false},"deviceId":"..."}}
```

回包 `{"type":"res","event":"agent","payload":{...}}`：

- `stream=assistant`：`phase=update` → `blocks[].deltaContent.content`；`phase=final` → `blocks[].fullContent`
- `stream=lifecycle` + `phase=final` → 本轮结束

---

## 🧰 附带 CLI

| 文件 | 作用 |
|---|---|
| `login.mjs` | 本地登录页（滑块自动解 + 短信验证码），产出 `mcloud.json` |
| `refresh-token.cjs` | adb 读 App mmkv 的 `fasdk_token`，刷新 `config.json` |
| `mcloud-ai-proxy.mjs` | 独立 OpenAI 兼容反代（不用 OpenCode 时） |
| `signin.cjs` | 云朵中心每日签到（AI豆），需要 `signin-ctx.json` |
| `query-points.cjs` | AI token 权益（50 万 aitokens）与本月消耗 |

先 `cp config.example.json config.json`。

---

## ⚠️ 已知限制

- 多轮 `messages` 会被拍平成一条文本（系统指令 + 对话历史）发送，不复用服务端 `sessionId`
- 未实现 tools / function-calling
- 签到依赖 H5 会话，过期需重抓 `signin-ctx.json`
- 短信登录的 `token` 与 `fasdk_token` 等价性待验证
- 旧版 OpenCode 若不支持 `authorize`，请用 `node login.mjs` 生成 `mcloud.json`

## 📄 License

MIT。`opencode2.mjs` 来自 [magpie-community/plugins](https://github.com/magpie-community/plugins)（MIT），按原样分发。
