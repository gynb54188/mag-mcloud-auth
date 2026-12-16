# mcloud-ai-proxy

把**中国移动云盘 App**里的 AI 助手（AI 空间 / 云盘智能体 / MClaw，域名 `ai.yun.139.com`）封装成**本地 OpenAI 兼容接口**；
附带「AI豆（云朵）签到」「AI token 额度查询」「登录态 token 刷新」三个小工具。

- 纯 Node.js（≥22，使用内置 `WebSocket`），**无第三方依赖**
- 只在本机 `127.0.0.1` 监听，不对外暴露
- 走的是 App 自己的账号会话（`Basic base64("mobile:<手机号>:<fasdk_token>")`），不重新登录

---

## 功能

| 能力 | 入口 |
|---|---|
| OpenAI 兼容聊天（含流式 SSE） | `GET /v1/models`、`POST /v1/chat/completions` |
| 模型列表（28 个：九天 / DeepSeek-V4.1-Flash / Qwen / GLM / Kimi / MiniMax …） | `models.json` |
| AI token 额度（50 万 aitokens）与月度消耗 | `query-points.cjs` |
| 云朵中心每日签到（AI豆） | `signin.cjs` + `signin-ctx.json` |
| 从设备刷新 `fasdk_token` | `refresh-token.cjs`（adb） |

---

## 抓到的协议（逆向记录）

### 1. AI 聊天（WebSocket）

```
wss://ai.yun.139.com/ws/agent/chat?sourceChannel=101&token=<urlencode(Basic ...)>&deviceId=<deviceId>
```

客户端发送：

```json
{
  "type": "req",
  "header": {"xYunVersion":"v1","xYunAppChannel":"101","xYunClientInfo":"...","xYunTid":"..."},
  "method": "chat.send",
  "params": {
    "sessionId": "", "agentType": "lingxi", "agentId": "lingxi",
    "message": "用户输入", "quickCommandKey": "", "modelCode": "jiutian",
    "requestTime": 0,
    "versionInfo": {"h5Version":"3.6.0","pcVersion":"","clientType":"1","clientVersion":"13.4.2"},
    "extra": {"enableForceNetworkSearch": true, "enableModelThinking": false},
    "deviceId": "..."
  }
}
```

服务端回包（`event=agent`）：

- `payload.stream = "assistant"`：
  - `blocks[].phase = "update"` → `blocks[].deltaContent.content`（增量）
  - `blocks[].phase = "final"` → `blocks[].fullContent`（完整）
- `payload.stream = "lifecycle"` 且 `phase = "final"` → 本轮结束

### 2. AI 模型配置 / 额度（HTTP）

- `POST https://ai.yun.139.com/api/outer/assistant/config/get`
  body `{"userId":"<userDomainId>","sourceChannel":"101"}` → `data.modelConfig[]`（28 个模型）
- `POST https://ypqy.mcloud.139.com/isbo2/openApi/queryAvailableBenefitV2`
  body `{"account":{"userDomainId":"..."},"benefitNo":"RHR135"}` → `benefitValue`（可用 AI tokens）
- `POST https://ypqy.mcloud.139.com/isbo2/openApi/queryMonthlyTokenConsumption`
  body `{"account":{"userDomainId":"..."}}` → `month` / `totalTokens`

### 3. 云朵中心签到（H5，`m.mcloud.139.com/ycloud/signin`）

页面：`https://m.mcloud.139.com/portal/mobilecloud/index.html?path=newsignin&sourceid=1097&token=<ssoToken>&targetSourceId=001005`

接口（需要 H5 的 cookie + `jwttoken` 头 + `isdeviceid` / `activityid` / `appversion`）：

| 接口 | 作用 |
|---|---|
| `GET /page/infoV3?client=app` | `total`（AI豆余额）、`signCount`、`monthDays`、`signInPoints`、`toReceive` |
| `GET /page/startSignIn?client=app&deviceId=...` | 签到，返回 `todaySignIn` |
| `POST /page/receiveV3` `{"client":"app","cloudId":550,"cloudType":3,"deviceId":"..."}` | 领取（`receive` / `total`） |
| `GET /page/getCode?op=code` | 页面会话 code |
| `POST /task/taskListV3` `{"marketname":"sign_in_3","client":0,"clientVersion":"13.4.2"}` | 签到任务列表 |
| `POST /page/doTaskPost` `{"client":"app","deviceId":"..."}` | 任务投递 |

### 4. 鉴权

- App 侧 `Authorization: Basic base64("mobile:" + 手机号 + ":" + fasdk_token)`。
- `fasdk_token` 存在 App 私有目录 mmkv：`/data/data/com.chinamobile.mcloud/files/mmkv/com.chinamobile.mcloud`（key `fasdk_token`，形如 `xxxx|1|RCS|<数字>|<串>`）。
- 手机号 = 同目录下形如 `\d{11}` 的文件名。

---

## 快速开始

### 1. 配置

```bash
cp config.example.json config.json
```

```json
{
  "authorization": "Basic <base64(mobile:<手机号>:<fasdk_token>)>",
  "deviceId": "<App 的 deviceId>",
  "userId": "<userDomainId>",
  "host": "ai.yun.139.com",
  "port": 8787,
  "defaultModel": "jiutian"
}
```

### 2. 从设备刷新 token（可选，adb 已连接且 App 已登录）

```bash
node refresh-token.cjs 127.0.0.1:5557
```

### 3. 启动反代

```bash
node mcloud-ai-proxy.mjs
# mcloud-ai-proxy listening on http://127.0.0.1:8787 host=ai.yun.139.com models=28
```

### 4. 调用

```bash
curl http://127.0.0.1:8787/v1/models
```

```bash
curl -X POST http://127.0.0.1:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"jiutian","messages":[{"role":"user","content":"2+2=?"}],"stream":false}'
```

`model` 可填模型 code（`jiutian`、`huoshan_deepseek_v4_1_flash`…）或中文名（`DeepSeek-V4.1-Flash`）。

### 5. 接 opencode

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "mcloud": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "mCloud AI",
      "options": { "baseURL": "http://127.0.0.1:8787/v1", "apiKey": "dummy" },
      "models": {
        "jiutian": { "name": "九天大模型" },
        "huoshan_deepseek_v4_1_flash": { "name": "DeepSeek-V4.1-Flash" }
      }
    }
  }
}
```

---

## 额度 / 签到

```bash
node query-points.cjs    # AI tokens 权益 + 本月消耗
node signin.cjs          # 云朵中心签到（读 signin-ctx.json）
```

`signin-ctx.json` 的获取：用 mitmproxy（或同类工具）抓一次 App 里「我的 → 云朵中心」的 H5 会话，取出
`cookie`（含 `jwtToken`）、`referer`、`user-agent`、`deviceId`、`cloudId=550`、`cloudType=3`，按
`signin-ctx.example.json` 填好。会话过期时接口返回 `90001 未登录`，重抓一次即可。

---

## 已知限制

- 多轮对话会被拍平成一条文本（系统指令 + 对话历史）放进 `message`，不复用服务端 `sessionId`。
- 只实现 OpenAI 兼容的 `/v1/models` 与 `/v1/chat/completions`，没有 tools/function-calling。
- 签到依赖 H5 会话（cookie + jwtToken），过期需要重抓；未做自动刷新。
- 仅供个人学习研究，请遵守相关服务条款。
