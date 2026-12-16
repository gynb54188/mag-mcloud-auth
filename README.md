# opencode-mcloud-auth

**OpenCode provider plugin** for the China Mobile Cloud Disk（中国移动云盘）AI assistant
（AI 空间 / 云盘智能体 / MClaw，域名 `ai.yun.139.com`）。

插件注册一个 OpenAI 兼容 provider `mcloud`，列出云盘 AI 的模型（九天大模型、DeepSeek-V4.1-Flash、Qwen、GLM、Kimi、MiniMax…共 28 个），
并把 OpenCode 的每次 chat 请求翻译成云盘 AI 的 WebSocket 协议（`wss://ai.yun.139.com/ws/agent/chat`），
用 App 账号的 `Authorization: Basic base64("mobile:<手机号>:<fasdk_token>")` 鉴权。

- 纯 ESM，无第三方依赖（Node ≥ 20 / Bun，使用内置 `WebSocket` / `ReadableStream`）
- 同时兼容 OpenCode 1.x（`opencode.mjs` 导出插件函数）与 2.x（`opencode2.mjs` 适配）

## 安装

```bash
npm i -g opencode-mcloud-auth
# 或在 opencode 的 config 里：
# { "plugin": ["opencode-mcloud-auth"] }
```

插件入口：

- `main`: `opencode.mjs` → `export { McloudAuthPlugin }`（OpenCode 1.x / magpie host）
- `exports["."]`: `opencode2.mjs` → OpenCode 2.x 的 `{id, setup}` 适配层

## 凭据

两种方式任选：

1. **配置文件**（推荐）：`~/.config/opencode/mcloud.json`（Windows：`%APPDATA%\opencode\mcloud.json`）

```json
{
  "authorization": "Basic <base64(mobile:<手机号>:<fasdk_token>)>",
  "deviceId": "<App 的 deviceId>",
  "userId": "<userDomainId>"
}
```

2. **插件 auth**：在 OpenCode 的 provider 登录里选 “mCloud account (Basic token)”，
   填入 `authorization` 与 `deviceId`（会存进 OpenCode 的 auth 存储）。

`fasdk_token` 在 App 私有目录的 mmkv 里（`/data/data/com.chinamobile.mcloud/files/mmkv/com.chinamobile.mcloud`，
key `fasdk_token`）；仓库里的 `refresh-token.cjs` 可以通过 adb 自动读出来并写入 `config.json`。

## 模型

`models.json` 是从 `POST https://ai.yun.139.com/api/outer/assistant/config/get` 抓到的 28 个模型
（code / 名称 / 上下文长度）。`model` 字段可以填 code（`jiutian`、`huoshan_deepseek_v4_1_flash`…）
或中文名（`DeepSeek-V4.1-Flash`）。

## 工作方式（插件钩子）

```js
{
  config(config)                 // 写入 config.provider.mcloud（npm: @ai-sdk/openai-compatible, api, models）
  provider: { id, models() }     // 模型列表
  auth: {
    provider,
    methods: [{ type: "api", label, prompts }],
    loader(getAuth)              // → { baseURL, apiKey, fetch }
  }
}
```

`fetch` 负责：

- `GET …/v1/models` → 模型列表
- `POST …/v1/chat/completions` → 建 WebSocket、发 `chat.send`，把
  `payload.stream=assistant / blocks[].deltaContent.content` 转成 SSE `chat.completion.chunk`，
  `lifecycle.final` 收尾并补 `data: [DONE]`；非流式则返回完整 `chat.completion`

### 上游协议（逆向记录）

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
- `stream=lifecycle` 且 `phase=final` → 本轮结束

## 附带命令行工具（非插件功能）

| 文件 | 作用 |
|---|---|
| `mcloud-ai-proxy.mjs` | 独立本地反代（`/v1/models`、`/v1/chat/completions`），适合不用 OpenCode 的场合 |
| `refresh-token.cjs` | adb 读取 App mmkv 的 `fasdk_token`，刷新 `config.json` |
| `signin.cjs` | 云朵中心每日签到（AI豆），需要 `signin-ctx.json`（H5 会话） |
| `query-points.cjs` | AI token 权益（50 万 aitokens）与本月消耗 |

先 `cp config.example.json config.json` 再跑这些脚本。

## 已知限制

- 多轮 `messages` 会被拍平成一条文本（系统指令 + 对话历史）发送，不复用服务端 `sessionId`
- 未实现 tools/function-calling
- 签到依赖 H5 会话，过期需重抓 `signin-ctx.json`

## 致谢 / License

MIT。`opencode2.mjs` 是 OpenCode 2.x 的适配层，来自
[magpie-community/plugins](https://github.com/magpie-community/plugins)（MIT），按原样随包分发。
