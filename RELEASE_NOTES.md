# Xiaomi MiMo Proxy v0.1.0

首个公开版本，面向 Claude Code 和 Anthropic 兼容 AI 编程客户端。

## 更新点

- 修复小米 MiMo 因缺少 `reasoning_content` / thinking block 回传导致的 `400 Param Incorrect`。
- 兼容 Claude Code 需要的模型列表、模型详情和 `count_tokens` 接口。
- 支持 `mimo-v2.5-pro[1m]` 与重复 `[1m]` 后缀归一化。
- 默认使用小米 Token Plan 上游地址。
- 提供 macOS Apple Silicon、macOS Intel、Windows x64 一键启动包。

## 注意

- 当前支持 Anthropic 兼容协议，不支持 OpenAI-compatible `/v1/chat/completions` 或 `/v1/responses`。
- 使用不支持多模态的模型时，请不要在 Claude Code 中继续传图片；必要时先 `/compact`。
