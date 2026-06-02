# Xiaomi MiMo Proxy v0.1.2

兼容性修复版本，面向 Claude Code 和 Anthropic 兼容 AI 编程客户端。

## 更新点

- 自动处理 Claude Code 新版可能插入到 `messages` 序列里的 `role: "system"` 消息。
- 代理会把这些 system role 消息迁移到 Anthropic 顶层 `system` 字段，避免 MiMo 等兼容接口因消息角色不合法返回 400。
- 不再要求用户必须手动配置 `CLAUDE_CODE_SIMPLE=1` 才能避开该问题。
- 保留 `reasoning_content` 修复、`count_tokens` 兼容、`[1m]` 后缀归一化和上游瞬时错误重试。

## 注意

- 当前支持 Anthropic 兼容协议，不支持 OpenAI-compatible `/v1/chat/completions` 或 `/v1/responses`。
- 使用不支持多模态的模型时，请不要在 Claude Code 中继续传图片；必要时先 `/compact`。
