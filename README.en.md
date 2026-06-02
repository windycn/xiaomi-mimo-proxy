# Xiaomi MiMo Proxy

Local Anthropic-compatible proxy for Xiaomi MiMo. It fixes common Claude Code / coding-agent failures such as `400 Param Incorrect` caused by missing `reasoning_content`, provides Claude Code compatibility endpoints, and ships as one-click macOS / Windows builds.

> Claude Code-first, but not Claude Code-only. Any client that can talk to a custom Anthropic-compatible endpoint can use this proxy. Tools such as Trae, Cursor, Continue, Cline, and similar coding agents may work when configured in Anthropic / Custom Anthropic mode. OpenAI-compatible mode, such as `/v1/chat/completions` or `/v1/responses`, is not supported by this proxy yet.

[中文 README](./README.md) | [中文详细手册](./USAGE.zh-CN.md)

## Why This Exists

Some MiMo reasoning models require previous assistant `thinking` / `reasoning_content` blocks to be passed back when tool-use history is sent again. Several coding agents keep `tool_use` history but omit the corresponding reasoning blocks. Xiaomi MiMo then returns:

```json
{
  "error": {
    "code": "400",
    "message": "Param Incorrect"
  }
}
```

This proxy sits between your local coding agent and Xiaomi MiMo:

```text
Claude Code / Anthropic-compatible agent -> local MiMo Proxy -> Xiaomi MiMo API
```

It caches MiMo thinking blocks from responses and restores them into later requests when possible. If the cache cannot match an old tool call, it degrades stale `tool_use` / `tool_result` blocks to plain text to reduce hard failures.

## Features

- Fixes missing `reasoning_content` / thinking-block replay issues.
- Converts `Authorization: Bearer ...` to Xiaomi's `api-key` header.
- Supports Token Plan endpoint by default.
- Provides local Claude Code compatibility for `/v1/models`, `/v1/models/{id}`, and `/v1/messages/count_tokens`.
- Moves Claude Code's message-level `role: "system"` entries to the top-level `system` field automatically.
- Normalizes Claude Code 1M aliases such as `mimo-v2.5-pro[1m]` and repeated suffixes like `mimo-v2.5-pro[1m][1m]` before forwarding upstream.
- Runs as a single executable on macOS and Windows.
- Has no runtime npm dependencies when using the packaged release.

## Official References

- Xiaomi MiMo docs: [https://platform.xiaomimimo.com/docs](https://platform.xiaomimimo.com/docs)
- Passing back `reasoning_content`: [https://platform.xiaomimimo.com/docs/zh-CN/usage-guide/passing-back-reasoning_content](https://platform.xiaomimimo.com/docs/zh-CN/usage-guide/passing-back-reasoning_content)
- Claude Code integration: [https://platform.xiaomimimo.com/docs/zh-CN/development-tools/claude-code](https://platform.xiaomimimo.com/docs/zh-CN/development-tools/claude-code)
- Token Plan: [https://platform.xiaomimimo.com/docs/zh-CN/token-plan](https://platform.xiaomimimo.com/docs/zh-CN/token-plan)
- Model list: [https://platform.xiaomimimo.com/docs/zh-CN/api-reference/models](https://platform.xiaomimimo.com/docs/zh-CN/api-reference/models)
- Error codes: [https://platform.xiaomimimo.com/docs/zh-CN/api-reference/error-codes](https://platform.xiaomimimo.com/docs/zh-CN/api-reference/error-codes)
- MiMo V2.5 price update / model announcement: [https://platform.xiaomimimo.com/docs/zh-CN/news/v2.5-price-update](https://platform.xiaomimimo.com/docs/zh-CN/news/v2.5-price-update)
- Reference project: [Mintneko/mimo-proxy](https://github.com/Mintneko/mimo-proxy)

## Supported Clients

Works best with Claude Code because the proxy includes Claude Code-specific compatibility shims.

Other clients are supported when they can configure an Anthropic-compatible provider:

- Anthropic-compatible base URL: `http://127.0.0.1:8899/anthropic`
- API key / auth token: your Xiaomi MiMo key
- Model name: for example `mimo-v2.5-pro`

For Trae-like tools, choose Anthropic as the provider if custom Anthropic base URLs are supported, then set the base URL to the local proxy. If the tool only supports custom OpenAI-compatible providers, this proxy cannot be used directly yet.

## OpenAI-Compatible API

Not supported yet.

This proxy currently implements Xiaomi MiMo's Anthropic-compatible message flow. It does not expose OpenAI-compatible endpoints such as:

- `/v1/chat/completions`
- `/v1/responses`
- `/v1/models` in OpenAI response format

Adding OpenAI-compatible support would require a protocol adapter from OpenAI chat / responses requests to Anthropic messages, plus response translation back to OpenAI format. That can be added as a future feature, but it is intentionally out of scope for the current Claude Code-focused release.

## Model And Multimodal Notes

Check Xiaomi's official model documentation before relying on a model capability. As of the current MiMo V2.5 docs:

| Model | Text / code | Image input | Notes |
| --- | --- | --- | --- |
| `mimo-v2.5-pro` | Yes | No / not recommended | Strong coding and reasoning model. Use text-only in Claude Code. |
| `mimo-v2.5` | Yes | Yes | General model with image understanding support. |
| `mimo-v2-omni` | Yes | Yes | Omni / multimodal model. |
| `mimo-v2-flash` | Yes | No / not recommended | Fast text model. |

If a non-multimodal model receives image blocks, Xiaomi may return request errors. In Claude Code, the practical recovery path is:

1. Run `/compact` to summarize and reduce the current context.
2. Tell Claude Code explicitly: `当前模型不支持图片，请不要再传图片，只保留文字描述。`
3. Send text-only prompts afterward.

This proxy does not silently remove user images by default because that can change the request semantics. It is safer to compact the session and make the agent stop sending image content.

## Quick Start

Download the release folder for your platform:

| Platform | Folder |
| --- | --- |
| Apple Silicon Mac | `release/mimo-proxy-mac-arm64` |
| Intel Mac | `release/mimo-proxy-mac-x64` |
| Windows 64-bit | `release/mimo-proxy-win-x64` |

Run:

```bash
# macOS
./start-macos.command
```

```bat
:: Windows
start-windows.bat
```

Keep the proxy window open. A healthy launch looks like:

```text
[mimo-proxy] listening on http://127.0.0.1:8899
[mimo-proxy] upstream https://token-plan-cn.xiaomimimo.com/anthropic
[mimo-proxy] Claude Code ANTHROPIC_BASE_URL=http://127.0.0.1:8899/anthropic
```

Health check:

```text
http://127.0.0.1:8899/health
```

## Claude Code Configuration

Edit `~/.claude/settings.json`:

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

Restart Claude Code after editing the file.

For 1M context display in Claude Code, Xiaomi documents the `[1m]` suffix format such as `mimo-v2.5-pro[1m]`. This proxy accepts both `mimo-v2.5-pro` and `mimo-v2.5-pro[1m]`, and strips the suffix before forwarding to Xiaomi. If your Claude Code version duplicates the suffix, for example `mimo-v2.5-pro[1m][1m]`, the proxy normalizes it too.

## Other Client Configuration

Use these values when a client supports custom Anthropic-compatible providers:

| Field | Value |
| --- | --- |
| Provider | Anthropic-compatible / custom Anthropic |
| Base URL | `http://127.0.0.1:8899/anthropic` |
| API key | Your Xiaomi MiMo API key |
| Model | `mimo-v2.5-pro` or another supported MiMo model |

If the client sends Anthropic-style tool-use history, the reasoning-content fix still applies. If the client uses OpenAI-compatible chat / responses format, this proxy will not adapt that protocol automatically.

## Configuration

`mimo-proxy.config.json`:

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

By default, the proxy uses Xiaomi Token Plan. For pay-as-you-go API usage, change `upstream`:

```json
{
  "upstream": "https://api.xiaomimimo.com/anthropic"
}
```

## Build From Source

```bash
npm install
npm run check
npm run package:all
```

Release folders are generated under `release/`.

## CLI

```bash
node src/mimo-proxy-service.cjs \
  --port 8899 \
  --upstream https://token-plan-cn.xiaomimimo.com/anthropic
```

Options:

- `--host`
- `--port`
- `--upstream`
- `--api-key`
- `--config`
- `--self-test`

Environment variables:

- `MIMO_PROXY_HOST`
- `MIMO_PROXY_PORT`
- `MIMO_PROXY_UPSTREAM`
- `MIMO_API_KEY`

## Troubleshooting

### `400 Param Incorrect`

Make sure your client is actually using the proxy base URL:

```text
http://127.0.0.1:8899/anthropic
```

For very old sessions, the proxy may not have cached reasoning blocks that were produced before it started. Start a new chat or compact the current session.

### `selected model may not exist`

Claude Code may call `/v1/messages/count_tokens` before sending the actual message. This proxy handles that locally. If you still see the error, restart the proxy and Claude Code, then check the proxy log.

### Claude Code sends message-level `role: "system"` and gets 400

Since `v0.1.2`, the proxy scans the `messages` array and moves unsupported message-level `role: "system"` entries to the top-level Anthropic `system` field automatically. Users do not need to set `CLAUDE_CODE_SIMPLE=1` manually.

### `502 Bad Gateway` or `terminated` in proxy logs

This is usually a transient Xiaomi Token Plan upstream disconnect or gateway hiccup. Since `v0.1.1`, the proxy retries `terminated`, 502, 503, 504, and similar transient failures automatically.

If it still happens often, increase `upstreamRetries` in `mimo-proxy.config.json`, for example to `3` or `4`, then restart the proxy.

### Image / multimodal errors

Do not send image content to text-only MiMo models such as `mimo-v2.5-pro`. In Claude Code, run `/compact`, then tell it to stop sending images and continue with text-only context.

### Port already in use

Change the proxy port in `mimo-proxy.config.json`, then update the client base URL.

## License

MIT
