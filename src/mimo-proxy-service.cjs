#!/usr/bin/env node

"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const VERSION = "0.1.2";

const DEFAULT_CONFIG = {
  host: "127.0.0.1",
  port: 8899,
  upstream: "https://token-plan-cn.xiaomimimo.com/anthropic",
  apiKey: "",
  cacheTtlSeconds: 7200,
  cacheMax: 2000,
  upstreamRetries: 2,
  upstreamRetryDelayMs: 800,
};

const cliOptions = parseArgs(process.argv.slice(2));

if (cliOptions.help) {
  printHelp();
  process.exit(0);
}

if (cliOptions.version) {
  console.log(VERSION);
  process.exit(0);
}

const fileConfig = loadConfig(cliOptions.config);
const settings = resolveSettings(DEFAULT_CONFIG, fileConfig, process.env, cliOptions);
const LISTEN_HOST = settings.host;
const LISTEN_PORT = Number(settings.port);
const UPSTREAM_BASE = normalizeUpstream(settings.upstream);
const API_KEY = settings.apiKey || "";
const CACHE_TTL_MS = Number(settings.cacheTtlSeconds) * 1000;
const CACHE_MAX = Number(settings.cacheMax);
const UPSTREAM_RETRIES = Number(settings.upstreamRetries);
const UPSTREAM_RETRY_DELAY_MS = Number(settings.upstreamRetryDelayMs);

const reasoningCache = new Map();
const toolUseIndex = new Map();

const MODEL_DEFINITIONS = [
  {
    id: "mimo-v2.5-pro[1m]",
    upstreamId: "mimo-v2.5-pro",
    displayName: "MiMo V2.5 Pro (1M)",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
  },
  {
    id: "mimo-v2.5-pro",
    upstreamId: "mimo-v2.5-pro",
    displayName: "MiMo V2.5 Pro",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
  },
  {
    id: "mimo-v2.5[1m]",
    upstreamId: "mimo-v2.5",
    displayName: "MiMo V2.5 (1M)",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
  },
  {
    id: "mimo-v2.5",
    upstreamId: "mimo-v2.5",
    displayName: "MiMo V2.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
  },
];

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--version" || arg === "-v") {
      options.version = true;
      continue;
    }
    if (arg === "--self-test") {
      options.selfTest = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`Unknown argument: ${arg}`);
    }

    const eqIndex = arg.indexOf("=");
    const name = arg.slice(2, eqIndex === -1 ? undefined : eqIndex);
    let value = eqIndex === -1 ? undefined : arg.slice(eqIndex + 1);
    if (value === undefined) {
      value = argv[i + 1];
      i += 1;
    }
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for --${name}`);
    }

    if (name === "api-key") {
      options.apiKey = value;
    } else if (name === "cache-ttl-seconds") {
      options.cacheTtlSeconds = value;
    } else if (name === "cache-max") {
      options.cacheMax = value;
    } else if (name === "upstream-retries") {
      options.upstreamRetries = value;
    } else if (name === "upstream-retry-delay-ms") {
      options.upstreamRetryDelayMs = value;
    } else if (["host", "port", "upstream", "config"].includes(name)) {
      options[name] = value;
    } else {
      throw new Error(`Unknown option: --${name}`);
    }
  }
  return options;
}

function printHelp() {
  console.log(`MiMo Reasoning Proxy Service ${VERSION}

Usage:
  mimo-proxy [options]
  node src/mimo-proxy-service.cjs [options]

Options:
  --host <host>                  Listen host, default 127.0.0.1
  --port <port>                  Listen port, default 8899
  --upstream <url>               MiMo Anthropic base URL
  --api-key <key>                MiMo API key. If omitted, request auth is forwarded.
  --config <file>                JSON config path
  --cache-ttl-seconds <seconds>  Thinking cache TTL, default 7200
  --cache-max <count>            Max cache entries, default 2000
  --upstream-retries <count>      Retry transient upstream failures, default 2
  --upstream-retry-delay-ms <ms>  Initial retry delay, default 800
  --self-test                    Run local transform tests and exit
  --version                      Print version
  --help                         Print this help

Claude Code base URL:
  http://127.0.0.1:8899/anthropic
`);
}

function loadConfig(explicitPath) {
  const candidates = [];
  if (explicitPath) {
    candidates.push(path.resolve(process.cwd(), explicitPath));
  } else {
    candidates.push(path.resolve(process.cwd(), "mimo-proxy.config.json"));
    candidates.push(path.resolve(path.dirname(process.execPath), "mimo-proxy.config.json"));
    candidates.push(path.resolve(__dirname, "..", "mimo-proxy.config.json"));
  }

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) {
      continue;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      return { ...parsed, __path: candidate };
    } catch (error) {
      throw new Error(`Failed to read config ${candidate}: ${error.message}`);
    }
  }
  return {};
}

function resolveSettings(defaults, config, env, cli) {
  const merged = {
    ...defaults,
    ...config,
    host: env.MIMO_PROXY_HOST || config.host || defaults.host,
    port: env.MIMO_PROXY_PORT || config.port || defaults.port,
    upstream: env.MIMO_PROXY_UPSTREAM || config.upstream || defaults.upstream,
    apiKey: env.MIMO_PROXY_API_KEY || env.MIMO_API_KEY || config.apiKey || defaults.apiKey,
    cacheTtlSeconds:
      env.MIMO_PROXY_CACHE_TTL_SECONDS || config.cacheTtlSeconds || defaults.cacheTtlSeconds,
    cacheMax: env.MIMO_PROXY_CACHE_MAX || config.cacheMax || defaults.cacheMax,
    upstreamRetries:
      env.MIMO_PROXY_UPSTREAM_RETRIES || config.upstreamRetries || defaults.upstreamRetries,
    upstreamRetryDelayMs:
      env.MIMO_PROXY_UPSTREAM_RETRY_DELAY_MS
      || config.upstreamRetryDelayMs
      || defaults.upstreamRetryDelayMs,
  };

  if (cli.host) merged.host = cli.host;
  if (cli.port) merged.port = cli.port;
  if (cli.upstream) merged.upstream = cli.upstream;
  if (cli.apiKey) merged.apiKey = cli.apiKey;
  if (cli.cacheTtlSeconds) merged.cacheTtlSeconds = cli.cacheTtlSeconds;
  if (cli.cacheMax) merged.cacheMax = cli.cacheMax;
  if (cli.upstreamRetries) merged.upstreamRetries = cli.upstreamRetries;
  if (cli.upstreamRetryDelayMs) merged.upstreamRetryDelayMs = cli.upstreamRetryDelayMs;

  return merged;
}

function normalizeUpstream(value) {
  let result = stripTrailingSlash(String(value || DEFAULT_CONFIG.upstream));
  if (result.endsWith("/v1")) {
    result = result.slice(0, -3);
  }
  return result;
}

function stripTrailingSlash(value) {
  return String(value).replace(/\/+$/, "");
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function sha256Short(value) {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function asContentBlocks(content) {
  if (Array.isArray(content)) {
    return content;
  }
  if (typeof content === "string" && content.length > 0) {
    return [{ type: "text", text: content }];
  }
  return [];
}

function hasBlockType(blocks, type) {
  return blocks.some((block) => block && block.type === type);
}

function toolUseIds(blocks) {
  return blocks
    .filter((block) => block && block.type === "tool_use" && block.id)
    .map((block) => block.id);
}

function messageHashFromBlocks(blocks) {
  const normalized = {
    role: "assistant",
    content: blocks.filter((block) => block && block.type !== "thinking"),
  };
  return sha256Short(stableStringify(normalized));
}

function pruneCache() {
  const now = Date.now();
  for (const [key, entry] of reasoningCache) {
    if (now - entry.ts > CACHE_TTL_MS) {
      reasoningCache.delete(key);
    }
  }
  for (const [key, entry] of toolUseIndex) {
    if (now - entry.ts > CACHE_TTL_MS) {
      toolUseIndex.delete(key);
    }
  }
  while (reasoningCache.size > CACHE_MAX) {
    const oldestKey = reasoningCache.keys().next().value;
    reasoningCache.delete(oldestKey);
  }
}

function cacheSet(key, thinkingBlocks, ids) {
  const entry = { thinkingBlocks: cloneJson(thinkingBlocks), ts: Date.now() };
  reasoningCache.delete(key);
  reasoningCache.set(key, entry);
  for (const id of ids) {
    toolUseIndex.set(id, entry);
  }
  pruneCache();
}

function cacheGetByBlocks(blocks) {
  const key = messageHashFromBlocks(blocks);
  const direct = reasoningCache.get(key);
  if (direct && Date.now() - direct.ts <= CACHE_TTL_MS) {
    reasoningCache.delete(key);
    reasoningCache.set(key, direct);
    return cloneJson(direct.thinkingBlocks);
  }
  for (const id of toolUseIds(blocks)) {
    const indexed = toolUseIndex.get(id);
    if (indexed && Date.now() - indexed.ts <= CACHE_TTL_MS) {
      return cloneJson(indexed.thinkingBlocks);
    }
  }
  return null;
}

function cacheThinkingFromMessage(message) {
  const blocks = asContentBlocks(message && message.content);
  const thinkingBlocks = blocks.filter((block) => block && block.type === "thinking");
  const ids = toolUseIds(blocks);
  if (thinkingBlocks.length === 0 || ids.length === 0) {
    return false;
  }
  cacheSet(messageHashFromBlocks(blocks), thinkingBlocks, ids);
  log(`cached thinking blocks for ${ids.length} tool_use block(s)`);
  return true;
}

function insertThinkingBlocks(blocks, thinkingBlocks) {
  const firstToolUse = blocks.findIndex((block) => block && block.type === "tool_use");
  const index = firstToolUse === -1 ? 0 : firstToolUse;
  return [...blocks.slice(0, index), ...cloneJson(thinkingBlocks), ...blocks.slice(index)];
}

function compactJson(value, limit = 600) {
  const text = stableStringify(value);
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function degradeAssistantBlocks(blocks) {
  const ids = [];
  const content = [];
  for (const block of blocks) {
    if (!block || block.type === "thinking") {
      continue;
    }
    if (block.type === "tool_use") {
      ids.push(block.id);
      content.push({
        type: "text",
        text: `[Tool call: ${block.name || "unknown"} id=${block.id || "unknown"} input=${compactJson(
          block.input || {},
        )}]`,
      });
      continue;
    }
    content.push(block);
  }
  return { content, ids: ids.filter(Boolean) };
}

function toolResultText(block) {
  const raw = block.content;
  let value = "";
  if (typeof raw === "string") {
    value = raw;
  } else if (Array.isArray(raw)) {
    value = raw
      .map((item) => {
        if (item && item.type === "text") {
          return item.text || "";
        }
        return stableStringify(item);
      })
      .join("\n");
  } else if (raw !== undefined) {
    value = stableStringify(raw);
  }
  return `[Tool result for ${block.tool_use_id || "unknown"}]\n${value}`;
}

function contentToPlainText(content) {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        if (item && item.type === "text") {
          return item.text || "";
        }
        return item === undefined ? "" : stableStringify(item);
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content && content.type === "text") {
    return content.text || "";
  }
  return content === undefined || content === null ? "" : stableStringify(content);
}

function appendSystemContent(existingSystem, systemContents) {
  const incomingText = systemContents
    .map(contentToPlainText)
    .filter(Boolean)
    .join("\n\n");
  if (!incomingText) {
    return existingSystem;
  }
  if (existingSystem === undefined || existingSystem === null || existingSystem === "") {
    return incomingText;
  }
  if (typeof existingSystem === "string") {
    return `${existingSystem}\n\n${incomingText}`;
  }
  if (Array.isArray(existingSystem)) {
    return [...existingSystem, { type: "text", text: incomingText }];
  }
  const existingText = contentToPlainText(existingSystem);
  return existingText ? `${existingText}\n\n${incomingText}` : incomingText;
}

function normalizeSystemRoleMessages(body) {
  if (!body || !Array.isArray(body.messages)) {
    return { movedSystemMessages: 0 };
  }

  const systemContents = [];
  const messages = [];
  for (const message of body.messages) {
    if (message && String(message.role || "").toLowerCase() === "system") {
      systemContents.push(message.content);
      continue;
    }
    messages.push(message);
  }

  if (systemContents.length === 0) {
    return { movedSystemMessages: 0 };
  }

  body.messages = messages;
  body.system = appendSystemContent(body.system, systemContents);
  return { movedSystemMessages: systemContents.length };
}

function injectThinkingIntoMessages(messages) {
  const degradedToolUseIds = new Set();
  let injected = 0;
  let degraded = 0;
  let convertedToolResults = 0;

  for (const message of messages || []) {
    if (!message || message.role !== "assistant") {
      continue;
    }
    const blocks = asContentBlocks(message.content);
    if (!hasBlockType(blocks, "tool_use") || hasBlockType(blocks, "thinking")) {
      continue;
    }
    const cached = cacheGetByBlocks(blocks);
    if (cached) {
      message.content = insertThinkingBlocks(blocks, cached);
      injected += 1;
      continue;
    }
    const result = degradeAssistantBlocks(blocks);
    message.content = result.content;
    for (const id of result.ids) {
      degradedToolUseIds.add(id);
    }
    degraded += 1;
  }

  if (degradedToolUseIds.size > 0) {
    for (const message of messages || []) {
      if (!message || message.role !== "user" || !Array.isArray(message.content)) {
        continue;
      }
      message.content = message.content.map((block) => {
        if (block && block.type === "tool_result" && degradedToolUseIds.has(block.tool_use_id)) {
          convertedToolResults += 1;
          return { type: "text", text: toolResultText(block) };
        }
        return block;
      });
    }
  }

  return { injected, degraded, convertedToolResults };
}

function stripClaudeContextSuffix(model) {
  if (typeof model !== "string") {
    return { model, changed: false };
  }
  const stripped = model.replace(/(?:\s*\[1m\]\s*)+$/i, "");
  return {
    model: stripped,
    changed: stripped !== model,
  };
}

function collapseClaudeContextSuffix(model) {
  if (typeof model !== "string") {
    return model;
  }
  const stripped = stripClaudeContextSuffix(model);
  return stripped.changed ? `${stripped.model}[1m]` : model;
}

function modelInfo(modelId) {
  const normalizedId = collapseClaudeContextSuffix(String(modelId || ""));
  return MODEL_DEFINITIONS.find((model) => model.id === normalizedId)
    || MODEL_DEFINITIONS.find((model) => model.upstreamId === normalizedId)
    || null;
}

function anthropicModelPayload(model) {
  return {
    type: "model",
    id: model.id,
    display_name: model.displayName,
    created_at: "2026-05-27T00:00:00Z",
    context_window: model.contextWindow,
    max_output_tokens: model.maxOutputTokens,
  };
}

function modelListResponse(res) {
  const data = MODEL_DEFINITIONS.map(anthropicModelPayload);
  jsonResponse(res, 200, {
    data,
    first_id: data[0] && data[0].id,
    last_id: data[data.length - 1] && data[data.length - 1].id,
    has_more: false,
  });
}

function modelDetailResponse(res, id) {
  const model = modelInfo(decodeURIComponent(id));
  if (!model) {
    jsonResponse(res, 404, {
      type: "error",
      error: {
        type: "not_found_error",
        message: `Model not found: ${id}`,
      },
    });
    return;
  }
  jsonResponse(res, 200, anthropicModelPayload(model));
}

function estimateTextTokens(text) {
  if (typeof text !== "string" || text.length === 0) {
    return 0;
  }
  const chars = Array.from(text);
  const cjkChars = chars.filter((char) => /[\u3400-\u9fff\uf900-\ufaff]/u.test(char)).length;
  const otherChars = chars.length - cjkChars;
  return Math.ceil(cjkChars + otherChars / 4);
}

function estimateJsonTokens(value) {
  if (value === null || value === undefined) {
    return 0;
  }
  if (typeof value === "string") {
    return estimateTextTokens(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return 1;
  }
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + estimateJsonTokens(item), value.length);
  }
  if (typeof value === "object") {
    return Object.entries(value).reduce(
      (sum, [key, item]) => sum + estimateTextTokens(key) + estimateJsonTokens(item),
      Object.keys(value).length,
    );
  }
  return 0;
}

function estimateMessageTokens(message) {
  if (!message || typeof message !== "object") {
    return 0;
  }
  return 8 + estimateTextTokens(message.role || "") + estimateJsonTokens(message.content);
}

function estimateInputTokens(body) {
  if (!body || typeof body !== "object") {
    return 1;
  }
  const messages = Array.isArray(body.messages)
    ? body.messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0)
    : 0;
  const system = estimateJsonTokens(body.system);
  const tools = estimateJsonTokens(body.tools);
  const extras = estimateJsonTokens({
    tool_choice: body.tool_choice,
    metadata: body.metadata,
    thinking: body.thinking,
  });
  return Math.max(1, Math.ceil(16 + system + messages + tools + extras));
}

function countTokensResponse(res, body) {
  jsonResponse(res, 200, {
    input_tokens: estimateInputTokens(body),
  });
}

function log(message) {
  process.stdout.write(`[mimo-proxy] ${message}\n`);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function jsonResponse(res, statusCode, body, headers = {}) {
  if (res.destroyed || res.writableEnded) {
    return false;
  }
  if (res.headersSent) {
    res.end();
    return false;
  }
  const text = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    ...headers,
  });
  res.end(text);
  return true;
}

function healthResponse(res) {
  jsonResponse(res, 200, {
    ok: true,
    service: "mimo-reasoning-proxy-service",
    version: VERSION,
    upstream: UPSTREAM_BASE,
    cache_size: reasoningCache.size,
    tool_use_index_size: toolUseIndex.size,
  });
}

function upstreamPath(pathname) {
  return pathname.replace(/^\/anthropic(?=\/|$)/, "") || "/";
}

function upstreamUrl(req) {
  const incoming = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  return `${UPSTREAM_BASE}${upstreamPath(incoming.pathname)}${incoming.search}`;
}

function isMessagesPath(req) {
  const incoming = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  return req.method === "POST" && upstreamPath(incoming.pathname) === "/v1/messages";
}

function isCountTokensPath(req) {
  const incoming = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  return req.method === "POST" && upstreamPath(incoming.pathname) === "/v1/messages/count_tokens";
}

function bearerToken(authHeader) {
  if (!authHeader) {
    return "";
  }
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function upstreamHeaders(req) {
  const blocked = new Set([
    "host",
    "connection",
    "content-length",
    "accept-encoding",
    "transfer-encoding",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "upgrade",
  ]);
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    const key = name.toLowerCase();
    if (!blocked.has(key) && value !== undefined) {
      headers[key] = Array.isArray(value) ? value.join(", ") : value;
    }
  }

  const keyFromBearer = bearerToken(headers.authorization);
  const keyFromRequest = headers["x-api-key"] || headers["api-key"] || keyFromBearer;
  const finalApiKey = API_KEY || keyFromRequest;
  if (finalApiKey) {
    headers["api-key"] = finalApiKey;
    delete headers.authorization;
    delete headers["x-api-key"];
  }

  headers["content-type"] = "application/json";
  return headers;
}

function responseHeaders(upstreamResp) {
  const blocked = new Set([
    "connection",
    "content-encoding",
    "content-length",
    "keep-alive",
    "transfer-encoding",
    "upgrade",
  ]);
  const headers = {};
  for (const [name, value] of upstreamResp.headers) {
    if (!blocked.has(name.toLowerCase())) {
      headers[name] = value;
    }
  }
  return headers;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryStatus(statusCode) {
  return [408, 425, 429, 500, 502, 503, 504, 529].includes(Number(statusCode));
}

function isTransientUpstreamError(error) {
  const message = `${error && error.name ? error.name : ""} ${error && error.message ? error.message : ""}`;
  return /terminated|fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|socket|network|aborted/i.test(message);
}

async function fetchUpstream(req, bodyToSend) {
  return fetch(upstreamUrl(req), {
    method: req.method,
    headers: upstreamHeaders(req),
    body: ["GET", "HEAD"].includes(req.method) ? undefined : bodyToSend,
  });
}

async function readUpstreamBody(upstreamResp, req, clientModel) {
  const contentType = upstreamResp.headers.get("content-type") || "";
  if (isMessagesPath(req) && contentType.includes("text/event-stream")) {
    return {
      bytes: await bufferSseAndCache(upstreamResp, clientModel),
      contentType,
    };
  }
  return {
    bytes: Buffer.from(await upstreamResp.arrayBuffer()),
    contentType,
  };
}

async function fetchBufferedUpstreamWithRetries(req, bodyToSend, clientModel) {
  const maxRetries = Number.isFinite(UPSTREAM_RETRIES) && UPSTREAM_RETRIES > 0
    ? Math.floor(UPSTREAM_RETRIES)
    : 0;
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const upstreamResp = await fetchUpstream(req, bodyToSend);
      const body = await readUpstreamBody(upstreamResp, req, clientModel);
      if (attempt < maxRetries && shouldRetryStatus(upstreamResp.status)) {
        log(
          `upstream ${upstreamResp.status} for ${req.method} ${req.url}; retry ${attempt + 1}/${maxRetries}`,
        );
        await sleep(UPSTREAM_RETRY_DELAY_MS * (attempt + 1));
        continue;
      }
      return { upstreamResp, ...body };
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries && isTransientUpstreamError(error)) {
        log(`upstream error "${error.message}" for ${req.method} ${req.url}; retry ${attempt + 1}/${maxRetries}`);
        await sleep(UPSTREAM_RETRY_DELAY_MS * (attempt + 1));
        continue;
      }
      throw error;
    }
  }

  throw lastError || new Error("Proxy upstream retry exhausted");
}

function cleanStreamBlock(block) {
  if (!block) {
    return block;
  }
  const copy = { ...block };
  if (copy._partial_json !== undefined) {
    if (copy.input === undefined) {
      try {
        copy.input = JSON.parse(copy._partial_json || "{}");
      } catch {
        copy.input = copy._partial_json;
      }
    }
    delete copy._partial_json;
  }
  return copy;
}

function applyAnthropicSseEvent(blocks, eventName, data) {
  if (!data || data === "[DONE]") {
    return;
  }
  let payload;
  try {
    payload = JSON.parse(data);
  } catch {
    return;
  }
  const type = payload.type || eventName;
  if (type === "content_block_start") {
    blocks[payload.index] = cloneJson(payload.content_block || {});
    return;
  }
  if (type === "content_block_delta") {
    const index = payload.index;
    blocks[index] ||= {};
    const block = blocks[index];
    const delta = payload.delta || {};
    if (delta.type === "text_delta") {
      block.type ||= "text";
      block.text = `${block.text || ""}${delta.text || ""}`;
    } else if (delta.type === "thinking_delta") {
      block.type ||= "thinking";
      block.thinking = `${block.thinking || ""}${delta.thinking || ""}`;
    } else if (delta.type === "signature_delta") {
      block.type ||= "thinking";
      block.signature = `${block.signature || ""}${delta.signature || ""}`;
    } else if (delta.type === "input_json_delta") {
      block.type ||= "tool_use";
      block._partial_json = `${block._partial_json || ""}${delta.partial_json || ""}`;
    }
    return;
  }
  if (type === "content_block_stop" && blocks[payload.index]) {
    blocks[payload.index] = cleanStreamBlock(blocks[payload.index]);
  }
}

function rewriteSsePayloadForClient(payloadText, clientModel) {
  if (!clientModel) {
    return payloadText;
  }
  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    return payloadText;
  }
  if (payload && payload.type === "message_start" && payload.message && payload.message.model) {
    payload.message.model = clientModel;
    return JSON.stringify(payload);
  }
  return payloadText;
}

function parseSseEvent(lines) {
  let eventName = "";
  const dataLines = [];
  const otherLines = [];
  for (const rawLine of lines) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    } else {
      otherLines.push(line);
    }
  }
  return { eventName, data: dataLines.join("\n"), otherLines };
}

function formatSseEvent(lines, clientModel, blocks) {
  const parsed = parseSseEvent(lines);
  const data = rewriteSsePayloadForClient(parsed.data, clientModel);
  const output = [];
  if (parsed.eventName) {
    output.push(`event: ${parsed.eventName}\n`);
  }
  for (const line of parsed.otherLines) {
    output.push(`${line}\n`);
  }
  for (const line of data.split("\n")) {
    output.push(`data: ${line}\n`);
  }
  output.push("\n");
  applyAnthropicSseEvent(blocks, parsed.eventName, parsed.data);
  return output.join("");
}

async function bufferSseAndCache(upstreamResp, clientModel) {
  const decoder = new TextDecoder();
  const blocks = [];
  const output = [];
  let lineBuffer = "";
  let eventLines = [];

  for await (const chunk of upstreamResp.body) {
    const buffer = Buffer.from(chunk);
    lineBuffer += decoder.decode(buffer, { stream: true });
    let newlineIndex;
    while ((newlineIndex = lineBuffer.indexOf("\n")) !== -1) {
      const line = lineBuffer.slice(0, newlineIndex);
      lineBuffer = lineBuffer.slice(newlineIndex + 1);
      if (line === "" || line === "\r") {
        output.push(formatSseEvent(eventLines, clientModel, blocks));
        eventLines = [];
      } else {
        eventLines.push(line);
      }
    }
  }
  lineBuffer += decoder.decode();
  if (lineBuffer.length > 0) {
    eventLines.push(lineBuffer);
  }
  if (eventLines.length > 0) {
    output.push(formatSseEvent(eventLines, clientModel, blocks));
  }

  cacheThinkingFromMessage({
    role: "assistant",
    content: blocks.filter(Boolean).map(cleanStreamBlock),
  });
  return Buffer.from(output.join(""));
}

async function proxyRequest(req, res) {
  const incoming = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const normalizedPath = upstreamPath(incoming.pathname);

  if (req.method === "GET" && (incoming.pathname === "/" || incoming.pathname === "/health")) {
    healthResponse(res);
    return;
  }

  if (req.method === "GET" && normalizedPath === "/v1/models") {
    modelListResponse(res);
    return;
  }

  if (req.method === "GET" && normalizedPath.startsWith("/v1/models/")) {
    modelDetailResponse(res, normalizedPath.slice("/v1/models/".length));
    return;
  }

  const rawBody = await readBody(req);
  let bodyToSend = rawBody.length > 0 ? rawBody : undefined;
  let clientModel = null;

  if ((isMessagesPath(req) || isCountTokensPath(req)) && rawBody.length > 0) {
    let body;
    try {
      body = JSON.parse(rawBody.toString("utf8"));
    } catch {
      jsonResponse(res, 400, { error: { message: "Invalid JSON body" } });
      return;
    }
    const modelResult = stripClaudeContextSuffix(body.model);
    if (modelResult.changed) {
      log(`model normalized ${body.model} -> ${modelResult.model}`);
      clientModel = collapseClaudeContextSuffix(body.model);
      body.model = modelResult.model;
    }
    const roleStats = normalizeSystemRoleMessages(body);
    if (roleStats.movedSystemMessages) {
      log(`moved ${roleStats.movedSystemMessages} system role message(s) to top-level system`);
    }
    if (isCountTokensPath(req)) {
      countTokensResponse(res, body);
      return;
    }
    if (isMessagesPath(req)) {
      const stats = injectThinkingIntoMessages(body.messages);
      if (stats.injected || stats.degraded || stats.convertedToolResults) {
        log(
          `request transformed injected=${stats.injected} degraded=${stats.degraded} tool_results=${stats.convertedToolResults}`,
        );
      }
    }
    bodyToSend = Buffer.from(JSON.stringify(body));
  }

  let upstreamResult;
  try {
    upstreamResult = await fetchBufferedUpstreamWithRetries(req, bodyToSend, clientModel);
  } catch (error) {
    log(`upstream failed ${req.method} ${req.url}: ${error.message}`);
    jsonResponse(res, 502, { error: { message: `Proxy upstream error: ${error.message}` } });
    return;
  }

  const { upstreamResp, bytes, contentType } = upstreamResult;
  if (isMessagesPath(req) && upstreamResp.ok && contentType.includes("application/json")) {
    try {
      const data = JSON.parse(bytes.toString("utf8"));
      cacheThinkingFromMessage(data);
      if (clientModel && data && data.model) {
        data.model = clientModel;
      }
      const rewritten = Buffer.from(JSON.stringify(data));
      res.writeHead(upstreamResp.status, responseHeaders(upstreamResp));
      res.end(rewritten);
      return;
    } catch {
      // Keep the upstream response unchanged if it is not valid JSON.
    }
  }
  const headers = responseHeaders(upstreamResp);
  if (contentType.includes("text/event-stream")) {
    headers["content-type"] = contentType || "text/event-stream";
    headers["cache-control"] ||= "no-cache";
  }
  res.writeHead(upstreamResp.status, headers);
  res.end(bytes);
}

async function runSelfTest() {
  reasoningCache.clear();
  toolUseIndex.clear();

  cacheThinkingFromMessage({
    role: "assistant",
    content: [
      { type: "thinking", thinking: "I should call the tool.", signature: "sig-1" },
      { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "pwd" } },
    ],
  });

  const cachedMessages = [
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "pwd" } }],
    },
  ];
  const cachedStats = injectThinkingIntoMessages(cachedMessages);
  assert.equal(cachedStats.injected, 1);
  assert.equal(cachedMessages[0].content[0].type, "thinking");

  const missingMessages = [
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "toolu_missing", name: "Read", input: { file_path: "a.txt" } }],
    },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_missing", content: "hello" }],
    },
  ];
  const missingStats = injectThinkingIntoMessages(missingMessages);
  assert.equal(missingStats.degraded, 1);
  assert.equal(missingStats.convertedToolResults, 1);
  assert.equal(missingMessages[0].content[0].type, "text");
  assert.equal(missingMessages[1].content[0].type, "text");

  const systemRoleBody = {
    system: "base system",
    messages: [
      { role: "user", content: "hello" },
      { role: "system", content: "adaptive thinking hint" },
      { role: "assistant", content: "hi" },
      { role: "system", content: [{ type: "text", text: "second system hint" }] },
    ],
  };
  assert.deepEqual(normalizeSystemRoleMessages(systemRoleBody), { movedSystemMessages: 2 });
  assert.deepEqual(systemRoleBody.messages.map((message) => message.role), ["user", "assistant"]);
  assert.equal(systemRoleBody.system, "base system\n\nadaptive thinking hint\n\nsecond system hint");

  const arraySystemBody = {
    system: [{ type: "text", text: "base" }],
    messages: [{ role: "system", content: "extra" }],
  };
  assert.deepEqual(normalizeSystemRoleMessages(arraySystemBody), { movedSystemMessages: 1 });
  assert.equal(arraySystemBody.system.length, 2);
  assert.deepEqual(arraySystemBody.system[1], { type: "text", text: "extra" });

  const headers = upstreamHeaders({
    headers: {
      authorization: "Bearer test-key",
      "anthropic-version": "2023-06-01",
    },
  });
  assert.equal(headers["api-key"], "test-key");
  assert.equal(headers.authorization, undefined);

  assert.deepEqual(stripClaudeContextSuffix("mimo-v2.5-pro[1m]"), {
    model: "mimo-v2.5-pro",
    changed: true,
  });
  assert.deepEqual(stripClaudeContextSuffix("mimo-v2.5-pro [1M]"), {
    model: "mimo-v2.5-pro",
    changed: true,
  });
  assert.deepEqual(stripClaudeContextSuffix("mimo-v2.5-pro[1m][1m]"), {
    model: "mimo-v2.5-pro",
    changed: true,
  });
  assert.deepEqual(stripClaudeContextSuffix("mimo-v2.5-pro [1M] [1m]"), {
    model: "mimo-v2.5-pro",
    changed: true,
  });
  assert.equal(collapseClaudeContextSuffix("mimo-v2.5-pro[1m][1m]"), "mimo-v2.5-pro[1m]");
  assert.equal(modelInfo("mimo-v2.5-pro[1m][1m]").id, "mimo-v2.5-pro[1m]");
  assert.equal(estimateInputTokens({
    model: "mimo-v2.5-pro",
    messages: [{ role: "user", content: "你好" }],
  }) > 1, true);
  assert.equal(shouldRetryStatus(502), true);
  assert.equal(shouldRetryStatus(400), false);
  assert.equal(isTransientUpstreamError(new Error("terminated")), true);
  assert.equal(isTransientUpstreamError(new Error("Bad Request")), false);
  const fakeStartedResponse = {
    destroyed: false,
    writableEnded: false,
    headersSent: true,
    ended: false,
    end() {
      this.ended = true;
    },
  };
  assert.equal(jsonResponse(fakeStartedResponse, 500, { error: { message: "boom" } }), false);
  assert.equal(fakeStartedResponse.ended, true);

  log("self-test passed");
}

function startServer() {
  if (!Number.isInteger(LISTEN_PORT) || LISTEN_PORT <= 0 || LISTEN_PORT > 65535) {
    throw new Error(`Invalid port: ${settings.port}`);
  }

  const server = http.createServer((req, res) => {
    proxyRequest(req, res).catch((error) => {
      log(`request failed ${req.method} ${req.url}: ${error.message}`);
      jsonResponse(res, 500, { error: { message: error.message } });
    });
  });

  server.listen(LISTEN_PORT, LISTEN_HOST, () => {
    log(`version ${VERSION}`);
    log(`listening on http://${LISTEN_HOST}:${LISTEN_PORT}`);
    log(`upstream ${UPSTREAM_BASE}`);
    log(`Claude Code ANTHROPIC_BASE_URL=http://${LISTEN_HOST}:${LISTEN_PORT}/anthropic`);
    if (fileConfig.__path) {
      log(`config ${fileConfig.__path}`);
    }
  });

  const shutdown = (signal) => {
    log(`stopping (${signal})`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("uncaughtException", (error) => {
    log(`uncaught exception: ${error.stack || error.message}`);
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    const message = reason && reason.stack ? reason.stack : String(reason);
    log(`unhandled rejection: ${message}`);
    process.exit(1);
  });
}

if (cliOptions.selfTest) {
  runSelfTest().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  startServer();
}
