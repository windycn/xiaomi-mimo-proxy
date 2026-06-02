# MiMo Reasoning Proxy 中文使用手册

这份手册面向只想把服务跑起来的使用者。你不需要了解代理内部实现，只需要完成三件事：

1. 启动本地代理服务。
2. 把 Claude Code 的 `ANTHROPIC_BASE_URL` 指向本地代理。
3. 使用你的 MiMo API Key。

本服务优先适配 Claude Code，但不是只能给 Claude Code 用。Trae、Cursor、Continue、Cline 等工具如果支持自定义 Anthropic / Custom Anthropic Provider，也可以把 Base URL 指向本代理。当前版本不支持 OpenAI-compatible 协议，例如 `/v1/chat/completions` 或 `/v1/responses`。

## 这个服务解决什么问题

Claude Code 使用小米 MiMo 模型时，如果开启 thinking/深度思考并发生工具调用，历史 assistant 消息里可能会带 `tool_use`，但缺少 MiMo 要求回传的 `thinking` 内容块。小米接口会因此返回：

```json
{
  "error": {
    "message": "Param Incorrect"
  }
}
```

本服务作为本地中间层：

```text
Claude Code -> 本地 MiMo Proxy -> 小米 MiMo API
```

它会缓存 MiMo 响应里的 `thinking` 内容块，并在 Claude Code 后续请求缺少这些内容时自动补回。

另外，小米 Claude Code 文档中提到的 `mimo-v2.5-pro[1m]` 是给 Claude Code 识别 1M 上下文用的后缀。小米 API 上游真实模型名仍然是 `mimo-v2.5-pro`。本代理会自动把发往上游的模型名从 `mimo-v2.5-pro[1m]` 或重复的 `mimo-v2.5-pro[1m][1m]` 改成 `mimo-v2.5-pro`。

本代理还会在本地兼容 Claude Code 会调用的模型列表、模型详情和 `count_tokens` 接口。小米 Token Plan 上游目前不直接提供 Anthropic 的 `count_tokens` endpoint，所以这里会本地估算 token 数，避免 Claude Code 在真正发消息前就报模型不可用。

`v0.1.2` 起，本代理还会自动处理 Claude Code 新版可能插入到 `messages` 序列里的 `role: "system"` 消息，把它们迁移到 Anthropic 顶层 `system` 字段。用户不需要额外配置 `CLAUDE_CODE_SIMPLE=1`。

## 支持哪些客户端

支持条件很简单：客户端必须能配置 Anthropic 兼容服务。

| 配置项 | 值 |
| --- | --- |
| Provider | Anthropic-compatible / Custom Anthropic |
| Base URL | `http://127.0.0.1:8899/anthropic` |
| API Key | 你的小米 MiMo API Key |
| Model | `mimo-v2.5-pro` 或其他支持的 MiMo 模型 |

如果客户端只能配置 OpenAI-compatible Provider，本代理当前不能直接使用。OpenAI 协议转换需要额外把 `/v1/chat/completions` 或 `/v1/responses` 转成 Anthropic messages 格式，这是后续可以加的功能。

## 模型和多模态注意事项

请以小米官方模型文档为准。按当前 MiMo V2.5 文档整理：

| 模型 | 文本 / 代码 | 图片输入 | 说明 |
| --- | --- | --- | --- |
| `mimo-v2.5-pro` | 支持 | 不支持 / 不建议 | 适合代码和推理，Claude Code 中建议纯文本使用 |
| `mimo-v2.5` | 支持 | 支持 | 通用模型，支持图片理解 |
| `mimo-v2-omni` | 支持 | 支持 | Omni / 多模态模型 |
| `mimo-v2-flash` | 支持 | 不支持 / 不建议 | 快速文本模型 |

如果不支持多模态的模型收到了图片 block，小米接口仍可能报错。Claude Code 里的处理办法：

1. 执行 `/compact`，让 Claude Code 压缩当前上下文。
2. 明确告诉 Claude Code：`当前模型不支持图片，请不要再传图片，只保留文字描述。`
3. 后续只发送文字，不要再粘贴图片或让它复用图片上下文。

代理默认不会偷偷删除用户图片，因为这会改变请求语义。更稳妥的方式是压缩会话并让客户端停止传图片。

## 下载哪个包

release 目录下有三个包：

| 系统 | 使用目录 |
| --- | --- |
| Apple Silicon Mac，M1/M2/M3/M4 | `release/mimo-proxy-mac-arm64` |
| Intel Mac | `release/mimo-proxy-mac-x64` |
| Windows 64 位 | `release/mimo-proxy-win-x64` |

把对应目录复制到你习惯的位置即可，比如桌面、文档目录或工具目录。

## 第一次启动

### macOS

进入对应的 mac release 目录，双击：

```text
start-macos.command
```

如果双击后 macOS 提示无法打开，可以在终端里进入目录后执行：

```bash
chmod +x start-macos.command mimo-proxy
./start-macos.command
```

如果文件是从网页下载的，macOS 可能加了隔离标记。仍然无法打开时执行：

```bash
xattr -dr com.apple.quarantine .
./start-macos.command
```

### Windows

进入 Windows release 目录，双击：

```text
start-windows.bat
```

如果 Windows 防火墙弹窗询问是否允许访问网络，允许本机/专用网络即可。这个服务默认只监听 `127.0.0.1`，也就是只给本机 Claude Code 使用。

## 启动成功的样子

终端窗口里看到类似输出就说明服务已启动：

```text
[mimo-proxy] version 0.1.0
[mimo-proxy] listening on http://127.0.0.1:8899
[mimo-proxy] upstream https://token-plan-cn.xiaomimimo.com/anthropic
[mimo-proxy] Claude Code ANTHROPIC_BASE_URL=http://127.0.0.1:8899/anthropic
```

不要关闭这个窗口。窗口关闭后代理服务也会停止。

你也可以在浏览器打开：

```text
http://127.0.0.1:8899/health
```

看到 `ok: true` 就是正常。

## 配置 Claude Code

编辑 Claude Code 配置文件：

macOS/Linux:

```text
~/.claude/settings.json
```

Windows:

```text
%USERPROFILE%\.claude\settings.json
```

推荐配置如下：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8899/anthropic",
    "ANTHROPIC_AUTH_TOKEN": "YOUR_MIMO_API_KEY",
    "ANTHROPIC_MODEL": "mimo-v2.5-pro",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "mimo-v2.5-pro",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "mimo-v2.5-pro",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "mimo-v2.5-pro"
  }
}
```

把 `YOUR_MIMO_API_KEY` 替换成你的小米 MiMo API Key。

不建议把所有默认模型都写成 `mimo-v2.5-pro[1m]`。部分 Claude Code 版本会再次拼接 1M 后缀，最后变成 `mimo-v2.5-pro[1m][1m]`。新版代理已经能兜底处理重复后缀，但配置里使用基础名更干净。

配置完成后，重启 Claude Code。进入 Claude Code 后可以用 `/status` 查看当前 base URL，应该能看到：

```text
http://127.0.0.1:8899/anthropic
```

然后执行 `/context`，如果显示约 `1M` 上下文，说明模型信息已被 Claude Code 识别。如果你手动选择了 `mimo-v2.5-pro[1m]`，代理也会在转发给小米前改回真实模型名。

## 按量计费和 Token Plan

本包默认使用 Token Plan 接口：

```json
{
  "upstream": "https://token-plan-cn.xiaomimimo.com/anthropic"
}
```

如果你使用按量计费接口，编辑 `mimo-proxy.config.json`，把 `upstream` 改成：

```json
{
  "upstream": "https://api.xiaomimimo.com/anthropic"
}
```

修改后重启代理服务。

## API Key 放在哪里

推荐方式：放在 Claude Code 的 `ANTHROPIC_AUTH_TOKEN` 里。

```json
{
  "env": {
    "ANTHROPIC_AUTH_TOKEN": "YOUR_MIMO_API_KEY"
  }
}
```

代理会自动把 Claude Code 发来的：

```text
Authorization: Bearer YOUR_MIMO_API_KEY
```

转换成小米接口需要的：

```text
api-key: YOUR_MIMO_API_KEY
```

备用方式：写入代理配置文件 `mimo-proxy.config.json`：

```json
{
  "apiKey": "YOUR_MIMO_API_KEY"
}
```

如果配置文件里写了 `apiKey`，代理会优先使用配置文件里的 key。

## 配置文件说明

`mimo-proxy.config.json` 示例：

```json
{
  "host": "127.0.0.1",
  "port": 8899,
  "upstream": "https://token-plan-cn.xiaomimimo.com/anthropic",
  "apiKey": "",
  "cacheTtlSeconds": 7200,
  "cacheMax": 2000,
  "upstreamRetries": 2,
  "upstreamRetryDelayMs": 800
}
```

字段说明：

| 字段 | 说明 |
| --- | --- |
| `host` | 本地监听地址。默认 `127.0.0.1`，只允许本机访问 |
| `port` | 本地端口。默认 `8899` |
| `upstream` | 小米 MiMo Anthropic 兼容接口地址 |
| `apiKey` | 可选。写空时使用 Claude Code 传来的 key |
| `cacheTtlSeconds` | thinking 缓存保留秒数 |
| `cacheMax` | 最大缓存条目数 |
| `upstreamRetries` | 上游瞬时错误自动重试次数 |
| `upstreamRetryDelayMs` | 首次重试等待毫秒数，后续按次数线性增加 |

## 常见问题

### 仍然出现 400 Param Incorrect

先确认 Claude Code 真的走了代理：

```text
ANTHROPIC_BASE_URL=http://127.0.0.1:8899/anthropic
```

然后确认代理窗口里有请求日志。如果没有日志，说明 Claude Code 没有连到代理。

如果是一个已经很长的旧会话，代理启动前的历史工具调用可能没有缓存。服务会尝试降级旧 `tool_use/tool_result`，但极端情况下建议新开一个 Claude Code 会话。

### Claude Code 提示 selected model may not exist

先确认代理是新版，并且启动日志里的上游是：

```text
https://token-plan-cn.xiaomimimo.com/anthropic
```

再重启 Claude Code。Claude Code 会缓存当前会话里的模型选择，尤其是之前选过 `mimo-v2.5-pro[1m][1m]` 时，重启比单纯 `/model` 更稳。

### Claude Code 新版插入 system role 后报 400

部分 Claude Code 版本会因为“自适应思考”机制，在 `messages` 序列中插入 `role: "system"`。部分 Anthropic 兼容接口不接受这种消息角色，于是返回 400。

`v0.1.2` 起代理会自动把这些 system role 消息迁移到顶层 `system` 字段，不需要用户手动设置 `CLAUDE_CODE_SIMPLE=1`。

### 出现 502 Bad Gateway 或日志里有 terminated

这通常是小米 Token Plan 上游连接中途断开或网关短暂抖动。`v0.1.1` 起代理会对 `terminated`、502、503、504 等瞬时错误自动短重试。

如果仍然频繁出现，可以把 `mimo-proxy.config.json` 里的 `upstreamRetries` 调大，例如 `3` 或 `4`，然后重启代理。

### 端口 8899 被占用

改 `mimo-proxy.config.json`：

```json
{
  "port": 8898
}
```

同时把 Claude Code 配置改成：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8898/anthropic"
  }
}
```

### Claude Code 提示认证失败

检查 `ANTHROPIC_AUTH_TOKEN` 是否是有效的 MiMo API Key。

如果你把 key 写在 `mimo-proxy.config.json` 的 `apiKey` 里，也要重启代理服务。

### Token Plan 用户调用失败

检查 `mimo-proxy.config.json` 里的 `upstream` 是否是：

```text
https://token-plan-cn.xiaomimimo.com/anthropic
```

按量计费和 Token Plan 的上游地址不同。

### macOS 双击后窗口一闪而过

用终端手动启动，方便看到错误：

```bash
cd /path/to/mimo-proxy-mac-arm64
./start-macos.command
```

常见原因是端口被占用、文件没有执行权限，或 macOS 隔离标记未解除。

### Windows 双击后没有反应

用 PowerShell 或 CMD 进入目录后手动执行：

```bat
start-windows.bat
```

这样可以看到具体错误。

## 从源码运行

如果你不想用打包产物，也可以用 Node.js 直接运行：

```bash
cd standalone-mimo-proxy
npm install
npm start
```

自测：

```bash
npm run check
```

## 一键打包

安装依赖：

```bash
npm install
```

打包 macOS：

```bash
npm run package:mac
```

打包 Windows：

```bash
npm run package:win
```

全部打包：

```bash
npm run package:all
```

产物会输出到：

```text
release/
```

## 安全说明

默认配置只监听 `127.0.0.1`，也就是只有本机程序可以访问。

不建议把 `host` 改成 `0.0.0.0`，除非你明确知道自己在做什么。改成 `0.0.0.0` 后，局域网内其他设备可能也能访问这个代理。

不要把写有 API Key 的 `mimo-proxy.config.json` 发给别人。
