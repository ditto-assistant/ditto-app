"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { notACodingChat, redact } = require("./memory.cjs")

const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434"
const DEFAULT_EMBED_MODEL = "embeddinggemma"
const MAX_QUERY_CHARS = 500
const DEFAULT_SEARCH_LIMIT = 6
const MAX_SEARCH_LIMIT = 20
const DEFAULT_SNIPPET_CHARS = 400
const MIN_SNIPPET_CHARS = 64
const MAX_SNIPPET_CHARS = 1200
const MAX_SEARCH_PAYLOAD_BYTES = 48 * 1024
const MAX_SUBJECT_RESULTS = 6
const MAX_PROMPT_CHARS = 8_000
const MAX_SYSTEM_PROMPT_CHARS = 4_000
const MAX_SAVE_RESPONSE_CHARS = 16_000
const MAX_MODEL_RESPONSE_CHARS = 32_000
const DEFAULT_MODEL_TOKENS = 1024
const MIN_MODEL_TOKENS = 16
const MAX_MODEL_TOKENS = 4096
const MAX_MODEL_TURNS = 4
const DEFAULT_MODEL_TIMEOUT_MS = 60_000
const MIN_MODEL_TIMEOUT_MS = 1_000
const MAX_MODEL_TIMEOUT_MS = 120_000
const PROBE_TIMEOUT_MS = 1_200
const MAX_CONCURRENT_MODEL_RUNS = 2

// Explicit Sovereign local session ceilings (bounded by `/v1/models` max_model_len up to 131,072).
const SOVEREIGN_MAX_CONTEXT_TOKENS = 131_072
const SOVEREIGN_MAX_OUTPUT_TOKENS = 32_768
const SOVEREIGN_DEFAULT_OUTPUT_TOKENS = 4_096
const SOVEREIGN_MAX_PROMPT_CHARS = 524_288
const SOVEREIGN_MAX_SYSTEM_CHARS = 262_144
const SOVEREIGN_MAX_RESPONSE_CHARS = 262_144
const SOVEREIGN_MAX_IMAGES = 8
const SOVEREIGN_MAX_IMAGE_DATA_URL_CHARS = 12 * 1024 * 1024
const SOVEREIGN_DEFAULT_TIMEOUT_MS = 120_000
const SOVEREIGN_MAX_TIMEOUT_MS = 300_000
const SOVEREIGN_VISION_PATCH_SIZE = 28
const SOVEREIGN_MIN_IMAGE_TOKENS = 16
const SOVEREIGN_IMAGE_FRAMING_TOKENS = 4
const SOVEREIGN_MAX_IMAGE_DIMENSION = 16_384
const SOVEREIGN_MIN_OUTPUT_HEADROOM = 256
const SOVEREIGN_MAX_HTTP_RESPONSE_BYTES = 2 * 1024 * 1024
const SOVEREIGN_MAX_SSE_BYTES = 8 * 1024 * 1024
const SOVEREIGN_MAX_SSE_LINE_CHARS = 512 * 1024
const SOVEREIGN_MAX_TOOL_NAME_CHARS = 128
const SOVEREIGN_MAX_TOOL_ARGS_CHARS = 262_144
const SOVEREIGN_MAX_TOOLS_JSON_CHARS = 131_072

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])
const ALLOWED_LOCAL_MODEL_PROVIDERS = new Set(["ollama", "openai-compatible"])
const ALLOWED_EMBEDDERS = new Set(["auto", "ollama", "openai-compatible", "hash"])
const SAFE_MODEL_NAME = /^[A-Za-z0-9._:/@-]{1,128}$/
const SAFE_SESSION_ID = /^[A-Za-z0-9._:/@-]{1,128}$/
const RELAY_ACTIONS = Object.freeze([
  "local_harness_status",
  "local_memory_search",
  "local_model_run",
])

function assertLoopbackUrl(raw, label = "Local endpoint URL") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 512) {
    throw new Error(`${label} must be a valid loopback HTTP URL.`)
  }
  let parsed
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw new Error(`${label} must be a valid loopback HTTP URL.`)
  }
  const host = parsed.hostname.toLowerCase()
  if (
    parsed.protocol !== "http:" ||
    !LOOPBACK_HOSTS.has(host) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      `${label} must use http:// on loopback (127.0.0.1, localhost, or ::1).`
    )
  }
  const pathname = parsed.pathname.replace(/\/+$/, "")
  return `${parsed.origin}${pathname}`
}

function normalizeOptionalLoopbackUrl(raw, label) {
  if (raw === undefined || raw === null || raw === "") return ""
  return assertLoopbackUrl(raw, label)
}

function clampInt(value, fallback, min, max) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(num)))
}

function isEmbeddingModelName(name) {
  return /embed/i.test(String(name || ""))
}

function sanitizeSnippet(text, maxChars) {
  const cleaned = redact(String(text || ""))
    .replace(/\s+/g, " ")
    .trim()
  if (cleaned.length <= maxChars) return { text: cleaned, truncated: false }
  return {
    text: `${cleaned.slice(0, Math.max(0, maxChars - 1))}…`,
    truncated: true,
  }
}

function loadNativeBinding({
  bindingPath = null,
  existsSync = fs.existsSync,
  requireBinding = null,
} = {}) {
  const loader =
    typeof requireBinding === "function"
      ? requireBinding
      : (specifier) => require(specifier)

  if (typeof bindingPath === "string" && bindingPath.trim()) {
    const resolved = path.resolve(bindingPath)
    if (!existsSync(resolved)) {
      return {
        ok: false,
        binding: null,
        bindingPresent: false,
        source: resolved,
        error: "Native @ditto/harness-node binary is not built in this installation.",
      }
    }
    try {
      const mod = loader(resolved)
      if (!mod || typeof mod.Harness?.open !== "function") {
        return {
          ok: false,
          binding: null,
          bindingPresent: true,
          source: resolved,
          error: "Loaded native binding does not export Harness.open.",
        }
      }
      return {
        ok: true,
        binding: mod,
        bindingPresent: true,
        source: resolved,
        error: null,
      }
    } catch (error) {
      return {
        ok: false,
        binding: null,
        bindingPresent: true,
        source: resolved,
        error: String(error?.message || "Failed to load native harness binary.").slice(0, 240),
      }
    }
  }

  try {
    const mod = loader("@ditto/harness-node")
    if (!mod || typeof mod.Harness?.open !== "function") {
      return {
        ok: false,
        binding: null,
        bindingPresent: false,
        source: "@ditto/harness-node",
        error: "Package @ditto/harness-node does not export Harness.open.",
      }
    }
    return {
      ok: true,
      binding: mod,
      bindingPresent: true,
      source: "@ditto/harness-node",
      error: null,
    }
  } catch (error) {
    return {
      ok: false,
      binding: null,
      bindingPresent: false,
      source: null,
      error: String(
        error?.code === "MODULE_NOT_FOUND"
          ? "Optional @ditto/harness-node package is not installed."
          : error?.message || "Native @ditto/harness-node binary is unavailable."
      ).slice(0, 240),
    }
  }
}

async function probeOllama(baseUrl, fetchImpl = globalThis.fetch, embedModel = DEFAULT_EMBED_MODEL) {
  const safeBase = assertLoopbackUrl(baseUrl || DEFAULT_OLLAMA_BASE_URL, "Ollama base URL")
  if (typeof fetchImpl !== "function") {
    return { reachable: false, baseUrl: safeBase, models: [], hasEmbedModel: false }
  }
  try {
    const response = await fetchImpl(`${safeBase}/api/tags`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (!response.ok) {
      return { reachable: false, baseUrl: safeBase, models: [], hasEmbedModel: false }
    }
    const data = await response.json().catch(() => null)
    const models = Array.isArray(data?.models)
      ? data.models
          .map((item) => (typeof item?.name === "string" ? item.name.trim() : ""))
          .filter(Boolean)
          .slice(0, 24)
      : []
    const needle = String(embedModel || DEFAULT_EMBED_MODEL).toLowerCase()
    const hasEmbedModel = models.some(
      (name) => name.toLowerCase() === needle || name.toLowerCase().startsWith(`${needle}:`)
    )
    return { reachable: true, baseUrl: safeBase, models, hasEmbedModel }
  } catch {
    return { reachable: false, baseUrl: safeBase, models: [], hasEmbedModel: false }
  }
}

async function probeOpenAiCompatible(baseUrl, fetchImpl = globalThis.fetch, apiKey = "") {
  if (!baseUrl) {
    return { configured: false, reachable: false, baseUrl: "", models: [] }
  }
  const safeBase = assertLoopbackUrl(baseUrl, "OpenAI-compatible base URL")
  if (typeof fetchImpl !== "function") {
    return { configured: true, reachable: false, baseUrl: safeBase, models: [] }
  }
  const endpoint = safeBase.endsWith("/models")
    ? safeBase
    : safeBase.endsWith("/v1")
      ? `${safeBase}/models`
      : `${safeBase}/v1/models`
  try {
    const headers = {}
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const response = await fetchImpl(endpoint, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (!response.ok) {
      return { configured: true, reachable: false, baseUrl: safeBase, models: [] }
    }
    const data = await response.json().catch(() => null)
    const list = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : []
    const modelMeta = list
      .map((item) => {
        const id =
          typeof item?.id === "string"
            ? item.id.trim()
            : typeof item?.name === "string"
              ? item.name.trim()
              : ""
        const rawLen = Number(
          item?.max_model_len ??
            item?.context_length ??
            item?.max_context_length ??
            item?.meta?.n_ctx_train ??
            0
        )
        const maxModelLen =
          Number.isFinite(rawLen) && rawLen > 0
            ? Math.min(SOVEREIGN_MAX_CONTEXT_TOKENS, Math.trunc(rawLen))
            : null
        return id ? { id, maxModelLen } : null
      })
      .filter(Boolean)
      .slice(0, 24)
    const models = modelMeta.map((m) => m.id)
    const maxModelLen =
      modelMeta.find((m) => m.maxModelLen !== null)?.maxModelLen ?? null
    return {
      configured: true,
      reachable: true,
      baseUrl: safeBase,
      models,
      modelMeta,
      maxModelLen,
    }
  } catch {
    return { configured: true, reachable: false, baseUrl: safeBase, models: [] }
  }
}

/**
 * Decode pixel dimensions from inline PNG, JPEG, GIF, WebP, or BMP headers.
 * Returns `{ width, height }` or `null` if the header is unrecognized/corrupt.
 */
function parseImageDimensionsFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null

  // PNG: 89 50 4E 47 0D 0A 1A 0A + length(4) + "IHDR" + width(4BE) + height(4BE)
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a &&
    buf.toString("ascii", 12, 16) === "IHDR"
  ) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    return width > 0 && height > 0 ? { width, height } : null
  }

  // GIF: "GIF87a" or "GIF89a" + width(2LE) + height(2LE)
  if (
    buf.length >= 10 &&
    (buf.toString("ascii", 0, 6) === "GIF87a" ||
      buf.toString("ascii", 0, 6) === "GIF89a")
  ) {
    const width = buf.readUInt16LE(6)
    const height = buf.readUInt16LE(8)
    return width > 0 && height > 0 ? { width, height } : null
  }

  // WebP: "RIFF" + size(4) + "WEBP" + chunk ("VP8X" | "VP8L" | "VP8 ")
  if (
    buf.length >= 30 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16)
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >>> 14) & 0x3fff) + 1
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (
      chunk === "VP8 " &&
      buf.length >= 30 &&
      buf[23] === 0x9d &&
      buf[24] === 0x01 &&
      buf[25] === 0x2a
    ) {
      const width = buf.readUInt16LE(26) & 0x3fff
      const height = buf.readUInt16LE(28) & 0x3fff
      return width > 0 && height > 0 ? { width, height } : null
    }
  }

  // BMP: "BM" + ... + width(4LE) at 18 + height(4LE) at 22
  if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
    const width = Math.abs(buf.readInt32LE(18))
    const height = Math.abs(buf.readInt32LE(22))
    return width > 0 && height > 0 ? { width, height } : null
  }

  // JPEG: FF D8 ... walk marker segments to SOF0..SOF15 (excluding DHT/DAC/JPG)
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2
    while (pos + 3 < buf.length) {
      if (buf[pos] !== 0xff) {
        pos += 1
        continue
      }
      while (pos < buf.length && buf[pos] === 0xff) pos += 1
      if (pos >= buf.length) break
      const marker = buf[pos]
      pos += 1
      if (
        marker === 0x00 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd9)
      ) {
        continue
      }
      if (pos + 1 >= buf.length) break
      const segLen = buf.readUInt16BE(pos)
      if (segLen < 2) break
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && pos + 7 <= buf.length) {
        const height = buf.readUInt16BE(pos + 3)
        const width = buf.readUInt16BE(pos + 5)
        return width > 0 && height > 0 ? { width, height } : null
      }
      pos += segLen
    }
  }

  return null
}

/**
 * Estimate visual token cost for an inline `data:image/*;base64,...` image
 * from its actual decoded pixel dimensions (Qwen3.5 / Qwen-VL 28x28 merged
 * patch upper bound) and enforce a maximum dimension limit fail-closed.
 */
function estimateInlineImageTokens(dataUrl) {
  const commaIdx = typeof dataUrl === "string" ? dataUrl.indexOf(",") : -1
  if (commaIdx < 0) {
    const err = new Error("Inline image data URL is malformed.")
    err.code = "sovereign_local_context_exceeded"
    throw err
  }
  const b64 = dataUrl.slice(commaIdx + 1).trim()
  // Decode header prefix first (fast for PNG/GIF/WebP/typical JPEG); if JPEG
  // has large EXIF/APP segments before SOF, fall back to full buffer scan.
  const prefixLen = Math.min(b64.length, 262_144)
  const alignedPrefix = prefixLen - (prefixLen % 4)
  let dims = parseImageDimensionsFromBuffer(
    Buffer.from(b64.slice(0, alignedPrefix || b64.length), "base64")
  )
  if (!dims && b64.length > alignedPrefix) {
    dims = parseImageDimensionsFromBuffer(Buffer.from(b64, "base64"))
  }
  if (!dims) {
    const err = new Error(
      "Could not read inline image dimensions (supported formats: PNG, JPEG, WebP, GIF, BMP)."
    )
    err.code = "sovereign_local_context_exceeded"
    throw err
  }
  if (
    dims.width > SOVEREIGN_MAX_IMAGE_DIMENSION ||
    dims.height > SOVEREIGN_MAX_IMAGE_DIMENSION
  ) {
    const err = new Error(
      `Inline image dimensions (${dims.width}x${dims.height}) exceed the local limit (${SOVEREIGN_MAX_IMAGE_DIMENSION}px).`
    )
    err.code = "sovereign_local_context_exceeded"
    throw err
  }
  const patchTokens =
    Math.ceil(dims.width / SOVEREIGN_VISION_PATCH_SIZE) *
    Math.ceil(dims.height / SOVEREIGN_VISION_PATCH_SIZE)
  return Math.max(
    SOVEREIGN_MIN_IMAGE_TOKENS,
    patchTokens + SOVEREIGN_IMAGE_FRAMING_TOKENS
  )
}

/**
 * Read an HTTP response body with a strict byte cap before parsing JSON,
 * cancelling the Fetch reader on early exit so connections are released cleanly.
 */
async function readBoundedResponseText(
  res,
  maxBytes,
  { code = "sovereign_local_model_failed", label = "Local Sovereign model response" } = {}
) {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader()
    const chunks = []
    let totalBytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = value instanceof Uint8Array ? value : Buffer.from(value)
        totalBytes += chunk.byteLength
        if (totalBytes > maxBytes) {
          const err = new Error(`${label} exceeded ${maxBytes} bytes.`)
          if (code) err.code = code
          throw err
        }
        chunks.push(chunk)
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    return Buffer.concat(chunks).toString("utf8")
  }
  const text = await res.text()
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    const err = new Error(`${label} exceeded ${maxBytes} bytes.`)
    if (code) err.code = code
    throw err
  }
  return text
}

function sanitizeSovereignMessages(rawMessages) {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new Error("Sovereign local completion requires a non-empty messages array.")
  }
  let totalChars = 0
  let imageCount = 0
  const messages = []

  for (const msg of rawMessages) {
    if (!msg || typeof msg !== "object") {
      throw new Error("Invalid chat message object.")
    }
    const role = typeof msg.role === "string" ? msg.role.trim() : ""
    if (!["system", "user", "assistant", "tool"].includes(role)) {
      throw new Error(`Unsupported chat message role "${role}".`)
    }
    const clean = { role }
    if (role === "tool" && typeof msg.tool_call_id === "string") {
      clean.tool_call_id = msg.tool_call_id
    }
    if (typeof msg.name === "string" && msg.name.trim()) {
      clean.name = msg.name.trim().slice(0, 128)
    }
    if (role === "assistant" && Array.isArray(msg.tool_calls)) {
      const cleanToolCalls = []
      for (const tc of msg.tool_calls) {
        if (!tc || typeof tc !== "object") {
          throw new Error("Invalid assistant tool_call entry.")
        }
        const fnName =
          typeof tc.function?.name === "string" ? tc.function.name.trim() : ""
        if (!fnName || fnName.length > SOVEREIGN_MAX_TOOL_NAME_CHARS) {
          throw new Error("Invalid assistant tool_call function name.")
        }
        const fnArgs =
          typeof tc.function?.arguments === "string"
            ? tc.function.arguments
            : tc.function?.arguments === undefined || tc.function?.arguments === null
              ? ""
              : JSON.stringify(tc.function.arguments)
        if (fnArgs.length > SOVEREIGN_MAX_TOOL_ARGS_CHARS) {
          const err = new Error(
            `Assistant tool_call arguments exceed Sovereign local ceiling (${SOVEREIGN_MAX_TOOL_ARGS_CHARS} chars).`
          )
          err.code = "sovereign_local_context_exceeded"
          throw err
        }
        const tcId = typeof tc.id === "string" ? tc.id.slice(0, 128) : ""
        const tcType = typeof tc.type === "string" && tc.type.trim() ? tc.type.trim().slice(0, 32) : "function"
        totalChars += tcId.length + fnName.length + fnArgs.length
        cleanToolCalls.push({
          id: tcId,
          type: tcType,
          function: {
            name: fnName,
            arguments: fnArgs,
          },
        })
      }
      if (cleanToolCalls.length > 0) {
        clean.tool_calls = cleanToolCalls
      }
    }

    if (typeof msg.content === "string") {
      if (role === "system" && msg.content.length > SOVEREIGN_MAX_SYSTEM_CHARS) {
        throw new Error(
          `System prompt exceeds Sovereign local ceiling (${SOVEREIGN_MAX_SYSTEM_CHARS} chars).`
        )
      }
      totalChars += msg.content.length
      clean.content = msg.content
    } else if (Array.isArray(msg.content)) {
      const parts = []
      for (const part of msg.content) {
        if (!part || typeof part !== "object") continue
        if (part.type === "text" && typeof part.text === "string") {
          totalChars += part.text.length
          parts.push({ type: "text", text: part.text })
        } else if (part.type === "image_url" && part.image_url?.url) {
          const url = String(part.image_url.url)
          // Fail closed: ONLY inline `data:image/*` parts are allowed (never remote URLs).
          if (!/^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(url)) {
            throw new Error(
              "Sovereign local multimodal inputs only accept inline data:image/*;base64 payloads."
            )
          }
          if (url.length > SOVEREIGN_MAX_IMAGE_DATA_URL_CHARS) {
            throw new Error("Inline image exceeds Sovereign local size limit.")
          }
          imageCount += 1
          if (imageCount > SOVEREIGN_MAX_IMAGES) {
            throw new Error(`At most ${SOVEREIGN_MAX_IMAGES} images are supported per turn.`)
          }
          parts.push({ type: "image_url", image_url: { url } })
        } else {
          throw new Error(`Unsupported multimodal content part type "${String(part.type)}".`)
        }
      }
      clean.content = parts
    } else if (msg.content === null || msg.content === undefined) {
      clean.content = ""
    } else {
      throw new Error("Unsupported message content type.")
    }

    if (totalChars > SOVEREIGN_MAX_PROMPT_CHARS) {
      const err = new Error(
        `Combined Sovereign prompt exceeds local ceiling (${SOVEREIGN_MAX_PROMPT_CHARS} chars).`
      )
      err.code = "sovereign_local_context_exceeded"
      throw err
    }
    messages.push(clean)
  }

  return messages
}

async function consumeOpenAiSseStream(
  response,
  onDelta,
  {
    maxBytes = SOVEREIGN_MAX_SSE_BYTES,
    maxLineChars = SOVEREIGN_MAX_SSE_LINE_CHARS,
    maxToolNameChars = SOVEREIGN_MAX_TOOL_NAME_CHARS,
    maxToolArgsChars = SOVEREIGN_MAX_TOOL_ARGS_CHARS,
  } = {}
) {
  const decoder = new TextDecoder()
  let buffer = ""
  let content = ""
  let finishReason = null
  let usage = null
  let totalStreamBytes = 0
  let totalToolArgsChars = 0
  const toolCallsByIndex = new Map()

  const failSse = (message) => {
    const err = new Error(message)
    err.code = "sovereign_local_model_failed"
    return err
  }

  const processLine = (rawLine) => {
    if (rawLine.length > maxLineChars) {
      throw failSse(`Local model SSE line exceeded ${maxLineChars} chars.`)
    }
    const line = rawLine.trim()
    if (!line || !line.startsWith("data:")) return
    const dataStr = line.slice(5).trim()
    if (!dataStr || dataStr === "[DONE]") return
    let parsed
    try {
      parsed = JSON.parse(dataStr)
    } catch {
      return
    }
    if (parsed.usage && typeof parsed.usage === "object") {
      usage = parsed.usage
    }
    const choice = parsed?.choices?.[0]
    if (!choice) return
    if (choice.finish_reason) {
      finishReason = choice.finish_reason
    }
    const delta = choice.delta
    if (!delta || typeof delta !== "object") return
    if (typeof delta.content === "string" && delta.content.length > 0) {
      const remaining = SOVEREIGN_MAX_RESPONSE_CHARS - content.length
      if (remaining > 0) {
        const piece =
          delta.content.length > remaining
            ? delta.content.slice(0, remaining)
            : delta.content
        content += piece
        if (typeof onDelta === "function") {
          onDelta({ type: "content", delta: piece })
        }
      }
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = Number.isInteger(tc?.index) ? tc.index : 0
        const existing = toolCallsByIndex.get(idx) || {
          id: "",
          type: "function",
          function: { name: "", arguments: "" },
        }
        if (typeof tc.id === "string" && tc.id) existing.id = tc.id.slice(0, 128)
        if (typeof tc.type === "string" && tc.type) existing.type = tc.type.slice(0, 32)
        if (typeof tc.function?.name === "string" && tc.function.name) {
          if (existing.function.name.length + tc.function.name.length > maxToolNameChars) {
            throw failSse(
              `Local model tool call name exceeded ${maxToolNameChars} chars.`
            )
          }
          existing.function.name += tc.function.name
        }
        if (typeof tc.function?.arguments === "string" && tc.function.arguments) {
          if (totalToolArgsChars + tc.function.arguments.length > maxToolArgsChars) {
            throw failSse(
              `Local model tool call arguments exceeded ${maxToolArgsChars} chars.`
            )
          }
          totalToolArgsChars += tc.function.arguments.length
          existing.function.arguments += tc.function.arguments
        }
        toolCallsByIndex.set(idx, existing)
      }
    }
  }

  const consumeChunk = (chunk) => {
    const chunkBytes =
      typeof chunk === "string"
        ? Buffer.byteLength(chunk, "utf8")
        : chunk instanceof Uint8Array
          ? chunk.byteLength
          : Buffer.byteLength(String(chunk), "utf8")
    totalStreamBytes += chunkBytes
    if (totalStreamBytes > maxBytes) {
      throw failSse(`Local model SSE stream exceeded ${maxBytes} bytes.`)
    }
    buffer +=
      typeof chunk === "string"
        ? chunk
        : decoder.decode(chunk, { stream: true })
    let nl
    while ((nl = buffer.indexOf("\n")) >= 0) {
      processLine(buffer.slice(0, nl))
      buffer = buffer.slice(nl + 1)
    }
    if (buffer.length > maxLineChars) {
      throw failSse(`Local model SSE line buffer exceeded ${maxLineChars} chars.`)
    }
  }

  const body = response.body
  if (!body) {
    return { content, toolCalls: [], finishReason, usage }
  }
  if (typeof body.getReader === "function") {
    const reader = body.getReader()
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) consumeChunk(value)
      }
    } finally {
      await reader.cancel?.().catch(() => {})
      reader.releaseLock?.()
    }
  } else {
    try {
      for await (const chunk of body) {
        if (chunk) consumeChunk(chunk)
      }
    } finally {
      body.destroy?.()
      await body.cancel?.().catch(() => {})
    }
  }
  const tail = decoder.decode()
  if (tail) {
    buffer += tail
    if (buffer.length > maxLineChars) {
      throw failSse(`Local model SSE line buffer exceeded ${maxLineChars} chars.`)
    }
  }
  if (buffer.trim()) processLine(buffer)

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => tc)
    .filter((tc) => tc.function.name)

  return { content, toolCalls, finishReason, usage }
}

function normalizeSovereignToolCalls(
  rawToolCalls,
  {
    maxToolNameChars = SOVEREIGN_MAX_TOOL_NAME_CHARS,
    maxToolArgsChars = SOVEREIGN_MAX_TOOL_ARGS_CHARS,
  } = {}
) {
  if (!Array.isArray(rawToolCalls) || rawToolCalls.length === 0) {
    return []
  }
  const failTool = (message) => {
    const err = new Error(message)
    err.code = "sovereign_local_model_failed"
    return err
  }
  let totalToolArgsChars = 0
  const normalized = []
  for (const tc of rawToolCalls) {
    if (!tc || typeof tc !== "object") continue
    const fnName =
      typeof tc.function?.name === "string" ? tc.function.name : ""
    if (fnName.length > maxToolNameChars) {
      throw failTool(
        `Local model tool call name exceeded ${maxToolNameChars} chars.`
      )
    }
    const rawArgs = tc.function?.arguments
    const fnArgs =
      typeof rawArgs === "string"
        ? rawArgs
        : rawArgs === undefined || rawArgs === null
          ? ""
          : JSON.stringify(rawArgs)
    if (totalToolArgsChars + fnArgs.length > maxToolArgsChars) {
      throw failTool(
        `Local model tool call arguments exceeded ${maxToolArgsChars} chars.`
      )
    }
    totalToolArgsChars += fnArgs.length
    if (!fnName) continue
    normalized.push({
      id: typeof tc.id === "string" ? tc.id.slice(0, 128) : "",
      type:
        typeof tc.type === "string" && tc.type
          ? tc.type.slice(0, 32)
          : "function",
      function: {
        name: fnName,
        arguments: fnArgs,
      },
    })
  }
  return normalized
}

function combineAbortSignals(callerSignal, timeoutSignal) {
  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup: () => {} }
  }
  if (typeof AbortSignal.any === "function") {
    return {
      signal: AbortSignal.any([callerSignal, timeoutSignal]),
      cleanup: () => {},
    }
  }
  const controller = new AbortController()
  const onAbort = (src) => {
    if (!controller.signal.aborted) {
      controller.abort(src.reason)
    }
  }
  if (callerSignal.aborted) {
    controller.abort(callerSignal.reason)
    return { signal: controller.signal, cleanup: () => {} }
  }
  if (timeoutSignal.aborted) {
    controller.abort(timeoutSignal.reason)
    return { signal: controller.signal, cleanup: () => {} }
  }
  const onCallerAbort = () => onAbort(callerSignal)
  const onTimeoutAbort = () => onAbort(timeoutSignal)
  callerSignal.addEventListener("abort", onCallerAbort, { once: true })
  timeoutSignal.addEventListener("abort", onTimeoutAbort, { once: true })
  return {
    signal: controller.signal,
    cleanup: () => {
      callerSignal.removeEventListener("abort", onCallerAbort)
      timeoutSignal.removeEventListener("abort", onTimeoutAbort)
    },
  }
}

function chooseChatModel(models) {
  if (!Array.isArray(models) || models.length === 0) return ""
  const nonEmbed = models.find((name) => !isEmbeddingModelName(name))
  return nonEmbed || models[0]
}

function withTimeout(promise, timeoutMs, message) {
  let timer = null
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    if (typeof timer.unref === "function") timer.unref()
  })
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/**
 * Lazy, fault-tolerant adapter around `@ditto/harness-node` (Rust + embedded
 * Turso vector store + V2/MLP composite ranker + rig-core local model client).
 *
 * Guarantees:
 * - Never crashes Desktop startup if the native `.node` binary or Ollama is absent.
 * - Status reads never mutate or create the database on disk.
 * - Remote relay capabilities (`local_memory_search`, `local_harness_status`,
 *   `local_model_run`) enforce strict snippet bounds, payload caps, concurrency
 *   limits, and loopback-only model endpoints.
 */
class LocalHarness {
  constructor({
    dbPath,
    bindingPath = null,
    embedder = "auto",
    ollamaBaseUrl = DEFAULT_OLLAMA_BASE_URL,
    openaiCompatBaseUrl = "",
    openaiCompatApiKey = "",
    embedModel = DEFAULT_EMBED_MODEL,
    defaultModel = "",
    mlpWeightsPath = "",
    userId = "local",
    fallbackStore = null,
    requireBinding = null,
    fetchImpl = globalThis.fetch,
    existsSync = fs.existsSync,
    now = () => Date.now(),
  }) {
    if (typeof dbPath !== "string" || !dbPath.trim()) {
      throw new Error("LocalHarness requires an explicit dbPath.")
    }
    if (!ALLOWED_EMBEDDERS.has(embedder)) {
      throw new Error(
        `Unsupported embedder "${embedder}"; expected auto, ollama, openai-compatible, or hash.`
      )
    }
    this.dbPath = dbPath
    this.bindingPath = bindingPath || null
    this.embedderMode = embedder
    this.ollamaBaseUrl = assertLoopbackUrl(
      ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
      "Ollama base URL"
    )
    this.openaiCompatBaseUrl = normalizeOptionalLoopbackUrl(
      openaiCompatBaseUrl,
      "OpenAI-compatible base URL"
    )
    this.openaiCompatApiKey =
      typeof openaiCompatApiKey === "string" ? openaiCompatApiKey : ""
    this.embedModel =
      typeof embedModel === "string" && embedModel.trim()
        ? embedModel.trim().slice(0, 128)
        : DEFAULT_EMBED_MODEL
    this.defaultModel =
      typeof defaultModel === "string" && SAFE_MODEL_NAME.test(defaultModel.trim())
        ? defaultModel.trim()
        : ""
    this.mlpWeightsPath =
      typeof mlpWeightsPath === "string" ? mlpWeightsPath.trim() : ""
    this.userId = typeof userId === "string" && userId.trim() ? userId.trim() : "local"
    this.fallbackStore = typeof fallbackStore === "function" ? fallbackStore : null
    this.requireBinding = requireBinding
    this.fetchImpl = fetchImpl
    this.existsSync = existsSync
    this.now = now

    this._bindingState = null
    this._instance = null
    this._opening = null
    this._activeEmbedder = "unavailable"
    this._mlpLoaded = false
    this._activeModelRuns = 0
  }

  configure(patch = {}) {
    if (!patch || typeof patch !== "object") return
    let needsReopen = false
    if (patch.embedder !== undefined) {
      if (!ALLOWED_EMBEDDERS.has(patch.embedder)) {
        throw new Error("Unsupported local embedder setting.")
      }
      if (patch.embedder !== this.embedderMode) {
        this.embedderMode = patch.embedder
        needsReopen = true
      }
    }
    if (patch.ollamaBaseUrl !== undefined) {
      const next = assertLoopbackUrl(
        patch.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
        "Ollama base URL"
      )
      if (next !== this.ollamaBaseUrl) {
        this.ollamaBaseUrl = next
        needsReopen = true
      }
    }
    if (patch.openaiCompatBaseUrl !== undefined) {
      const next = normalizeOptionalLoopbackUrl(
        patch.openaiCompatBaseUrl,
        "OpenAI-compatible base URL"
      )
      if (next !== this.openaiCompatBaseUrl) {
        this.openaiCompatBaseUrl = next
        needsReopen = true
      }
    }
    if (patch.embedModel !== undefined) {
      const next =
        typeof patch.embedModel === "string" && patch.embedModel.trim()
          ? patch.embedModel.trim().slice(0, 128)
          : DEFAULT_EMBED_MODEL
      if (next !== this.embedModel) {
        this.embedModel = next
        needsReopen = true
      }
    }
    if (patch.defaultModel !== undefined) {
      const raw = typeof patch.defaultModel === "string" ? patch.defaultModel.trim() : ""
      if (raw && !SAFE_MODEL_NAME.test(raw)) {
        throw new Error("Invalid local model name.")
      }
      this.defaultModel = raw
    }
    if (needsReopen) {
      this._instance = null
      this._opening = null
      this._activeEmbedder = "unavailable"
      this._mlpLoaded = false
    }
  }

  getBindingState({ refresh = false } = {}) {
    if (!this._bindingState || refresh) {
      this._bindingState = loadNativeBinding({
        bindingPath: this.bindingPath,
        existsSync: this.existsSync,
        requireBinding: this.requireBinding,
      })
    }
    return this._bindingState
  }

  isBindingPresent() {
    if (typeof this.bindingPath === "string" && this.bindingPath.trim()) {
      return this.existsSync(path.resolve(this.bindingPath))
    }
    return this.getBindingState().bindingPresent
  }

  async resolveEmbedderOptions() {
    if (this.embedderMode === "hash") {
      return { embedder: "hash" }
    }
    if (this.embedderMode === "ollama") {
      return {
        embedder: "ollama",
        ollamaBaseUrl: this.ollamaBaseUrl,
        embedModel: this.embedModel,
      }
    }
    if (this.embedderMode === "openai-compatible") {
      if (!this.openaiCompatBaseUrl) {
        return { embedder: "hash", fallbackReason: "openaiCompatBaseUrl not configured" }
      }
      return {
        embedder: "openai-compatible",
        embedBaseUrl: this.openaiCompatBaseUrl,
        embedModel: this.embedModel,
        ...(this.openaiCompatApiKey ? { embedApiKey: this.openaiCompatApiKey } : {}),
      }
    }
    // Auto mode: prefer local Ollama with embedding model, then local
    // OpenAI-compatible server if configured, else deterministic hash fallback.
    const ollama = await probeOllama(this.ollamaBaseUrl, this.fetchImpl, this.embedModel)
    if (ollama.reachable && ollama.hasEmbedModel) {
      return {
        embedder: "ollama",
        ollamaBaseUrl: ollama.baseUrl,
        embedModel: this.embedModel,
      }
    }
    if (this.openaiCompatBaseUrl) {
      const compat = await probeOpenAiCompatible(
        this.openaiCompatBaseUrl,
        this.fetchImpl,
        this.openaiCompatApiKey
      )
      if (compat.reachable) {
        return {
          embedder: "openai-compatible",
          embedBaseUrl: compat.baseUrl,
          embedModel: this.embedModel,
          ...(this.openaiCompatApiKey ? { embedApiKey: this.openaiCompatApiKey } : {}),
        }
      }
    }
    return { embedder: "hash", fallbackReason: "local embedding endpoint unavailable" }
  }

  async ensureOpen() {
    if (this._instance) return this._instance
    if (this._opening) return this._opening

    this._opening = (async () => {
      const state = this.getBindingState({ refresh: !this._bindingState?.ok })
      if (!state.ok || !state.binding) {
        return null
      }
      const embedOpts = await this.resolveEmbedderOptions()
      const openOpts = {
        ollamaBaseUrl: this.ollamaBaseUrl,
        embedder: embedOpts.embedder,
        ...(embedOpts.embedBaseUrl ? { embedBaseUrl: embedOpts.embedBaseUrl } : {}),
        ...(embedOpts.embedModel ? { embedModel: embedOpts.embedModel } : {}),
        ...(embedOpts.embedApiKey ? { embedApiKey: embedOpts.embedApiKey } : {}),
        ...(this.mlpWeightsPath && this.existsSync(this.mlpWeightsPath)
          ? { mlpWeightsPath: this.mlpWeightsPath }
          : {}),
      }
      const instance = await state.binding.Harness.open(this.dbPath, openOpts)
      if (typeof instance.seedUser === "function") {
        await instance.seedUser(this.userId)
      }
      this._instance = instance
      this._activeEmbedder = embedOpts.embedder
      this._mlpLoaded = Boolean(openOpts.mlpWeightsPath)
      return instance
    })()

    try {
      return await this._opening
    } catch (error) {
      this._bindingState = {
        ...(this._bindingState || {}),
        ok: false,
        binding: null,
        bindingPresent: this.isBindingPresent(),
        error: String(error?.message || "Failed to open local Turso harness.").slice(0, 240),
      }
      return null
    } finally {
      this._opening = null
    }
  }

  /**
   * Read-only status probe. Never creates the database file or account folder.
   */
  async status({ probeEndpoints = true } = {}) {
    const bindingPresent = this.isBindingPresent()
    const state = bindingPresent
      ? this.getBindingState()
      : this._bindingState || {
          ok: false,
          binding: null,
          bindingPresent: false,
          error: "Native @ditto/harness-node binary is not built in this installation.",
        }
    const dbExists = this.dbPath !== ":memory:" && this.existsSync(this.dbPath)

    let stats = null
    let mlpLoaded = this._mlpLoaded
    let activeEmbedder = this._instance ? this._activeEmbedder : "unavailable"
    if (this._instance && typeof this._instance.status === "function") {
      try {
        const raw = await this._instance.status(this.userId)
        if (raw && typeof raw === "object") {
          stats = {
            memoryPairs: Number(raw.memoryPairs) || 0,
            subjects: Number(raw.subjects) || 0,
            subjectLinks: Number(raw.subjectLinks) || 0,
          }
          if (typeof raw.embedder === "string" && raw.embedder) {
            activeEmbedder = raw.embedder
          }
          if (typeof raw.mlpLoaded === "boolean") {
            mlpLoaded = raw.mlpLoaded
          }
        }
      } catch {
        // Non-fatal: keep reporting overall status cleanly.
      }
    }

    const [ollama, openaiCompatible] = probeEndpoints
      ? await Promise.all([
          probeOllama(this.ollamaBaseUrl, this.fetchImpl, this.embedModel),
          probeOpenAiCompatible(
            this.openaiCompatBaseUrl,
            this.fetchImpl,
            this.openaiCompatApiKey
          ),
        ])
      : [
          { reachable: false, baseUrl: this.ollamaBaseUrl, models: [], hasEmbedModel: false },
          {
            configured: Boolean(this.openaiCompatBaseUrl),
            reachable: false,
            baseUrl: this.openaiCompatBaseUrl,
            models: [],
          },
        ]

    let defaultModel = null
    if (this.defaultModel) {
      if (openaiCompatible.configured && openaiCompatible.reachable) {
        defaultModel = {
          provider: "openai-compatible",
          model: this.defaultModel,
          baseUrl: openaiCompatible.baseUrl,
        }
      } else if (ollama.reachable) {
        defaultModel = {
          provider: "ollama",
          model: this.defaultModel,
          baseUrl: ollama.baseUrl,
        }
      }
    } else if (ollama.reachable && ollama.models.length > 0) {
      const picked = chooseChatModel(ollama.models)
      if (picked) {
        defaultModel = { provider: "ollama", model: picked, baseUrl: ollama.baseUrl }
      }
    } else if (openaiCompatible.reachable && openaiCompatible.models.length > 0) {
      const picked = chooseChatModel(openaiCompatible.models)
      if (picked) {
        defaultModel = {
          provider: "openai-compatible",
          model: picked,
          baseUrl: openaiCompatible.baseUrl,
        }
      }
    }

    let harnessVersion = null
    if (state.ok && typeof state.binding?.harnessVersion === "function") {
      try {
        harnessVersion = String(state.binding.harnessVersion())
      } catch {
        harnessVersion = null
      }
    }

    return {
      available: Boolean(state.ok && state.binding),
      bindingPresent,
      bindingLoaded: Boolean(state.ok && state.binding),
      bindingError: state.ok ? null : state.error || null,
      harnessVersion,
      dbPath: this.dbPath,
      dbExists,
      dbOpened: Boolean(this._instance),
      embedderMode: this.embedderMode,
      embedder: activeEmbedder,
      mlpLoaded,
      stats,
      endpoints: {
        ollama,
        openaiCompatible,
      },
      defaultModel,
      capabilities: [...RELAY_ACTIONS],
    }
  }

  async saveMemory(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("Memory payload must be an object.")
    }
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : ""
    const response = typeof input.response === "string" ? input.response.trim() : ""
    if (!prompt || prompt.length > MAX_PROMPT_CHARS) {
      throw new Error(`Memory prompt must be between 1 and ${MAX_PROMPT_CHARS} characters.`)
    }
    if (response.length > MAX_SAVE_RESPONSE_CHARS) {
      throw new Error(`Memory response must be under ${MAX_SAVE_RESPONSE_CHARS} characters.`)
    }
    const instance = await this.ensureOpen()
    if (!instance) {
      const state = this.getBindingState()
      throw new Error(state.error || "Local Turso harness is not available.")
    }
    const payload = {
      userId: this.userId,
      ...(typeof input.id === "string" && input.id.trim()
        ? { id: input.id.trim().slice(0, 200) }
        : {}),
      ...(typeof input.sessionId === "string" && input.sessionId.trim()
        ? { sessionId: input.sessionId.trim().slice(0, 128) }
        : {}),
      ...(typeof input.title === "string" && input.title.trim()
        ? { title: redact(input.title.trim()).slice(0, 300) }
        : {}),
      ...(typeof input.summary === "string" && input.summary.trim()
        ? { summary: redact(input.summary.trim()).slice(0, 2000) }
        : {}),
      prompt: redact(prompt),
      response: redact(response || prompt),
      source:
        typeof input.source === "string" && input.source.trim()
          ? input.source.trim().slice(0, 80)
          : "desktop-local",
      ...(typeof input.sourceContext === "string" && input.sourceContext.trim()
        ? { sourceContext: input.sourceContext.trim().slice(0, 256) }
        : {}),
      ...(typeof input.timestamp === "string" && input.timestamp.trim()
        ? { timestamp: input.timestamp.trim() }
        : {}),
      ...(Array.isArray(input.subjects)
        ? {
            subjects: input.subjects
              .filter((s) => s && typeof s.text === "string" && s.text.trim())
              .slice(0, 12)
              .map((s) => ({
                text: redact(s.text.trim()).slice(0, 160),
                description:
                  typeof s.description === "string"
                    ? redact(s.description.trim()).slice(0, 400)
                    : "",
                key: Boolean(s.key),
              })),
          }
        : {}),
    }
    return instance.saveMemory(payload)
  }

  /**
   * Semantic + composite V2 retrieval over the user's on-device Turso DB,
   * returning strictly bounded snippets without uploading the full archive.
   */
  async searchMemories(rawParams = {}) {
    const params =
      rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
        ? rawParams
        : {}
    const query = typeof params.query === "string" ? params.query.trim() : ""
    if (!query || query.length > MAX_QUERY_CHARS) {
      throw new Error(`Search query must be between 1 and ${MAX_QUERY_CHARS} characters.`)
    }
    const limit = clampInt(params.limit, DEFAULT_SEARCH_LIMIT, 1, MAX_SEARCH_LIMIT)
    const maxSnippetChars = clampInt(
      params.maxSnippetChars,
      DEFAULT_SNIPPET_CHARS,
      MIN_SNIPPET_CHARS,
      MAX_SNIPPET_CHARS
    )
    const sessionId =
      typeof params.sessionId === "string" ? params.sessionId.trim() : ""
    if (sessionId && !SAFE_SESSION_ID.test(sessionId)) {
      throw new Error("Invalid sessionId filter.")
    }
    const variant =
      params.variant === "v1" || params.variant === "v2" ? params.variant : "v2"
    const minSimilarity =
      typeof params.minSimilarity === "number" &&
      Number.isFinite(params.minSimilarity) &&
      params.minSimilarity >= 0 &&
      params.minSimilarity <= 1
        ? params.minSimilarity
        : undefined
    const includeSubjects = Boolean(params.includeSubjects)
    const useComposite = params.useComposite !== false

    const dbExists = this.dbPath === ":memory:" || this.existsSync(this.dbPath)
    let instance = this._instance
    if (!instance && dbExists) {
      instance = await this.ensureOpen()
    }

    if (instance) {
      let rawMemories = []
      let engine = "turso-vector"
      let retrievalMeta = null

      if (useComposite && typeof instance.searchCompositeMemories === "function") {
        const composite = await instance.searchCompositeMemories(this.userId, query, {
          ...(sessionId ? { sessionId } : {}),
          limit,
          variant,
        })
        rawMemories = Array.isArray(composite?.memories) ? composite.memories : []
        retrievalMeta = composite?.metadata || null
        engine = "turso-composite"
      } else {
        rawMemories = await instance.searchMemories(this.userId, query, {
          ...(sessionId ? { sessionId } : {}),
          limit,
          ...(minSimilarity !== undefined ? { minSimilarity } : {}),
          ...(useComposite ? { useComposite: true, variant } : {}),
        })
        engine = useComposite ? "turso-composite" : "turso-vector"
      }

      const results = []
      let truncated = false
      let totalBytes = 0
      for (const mem of (Array.isArray(rawMemories) ? rawMemories : []).filter(notACodingChat).slice(0, limit)) {
        const rawText =
          mem?.summary ||
          [mem?.prompt, mem?.response].filter(Boolean).join(" — ") ||
          ""
        const snippetInfo = sanitizeSnippet(rawText, maxSnippetChars)
        if (snippetInfo.truncated) truncated = true
        const item = {
          id: typeof mem?.id === "string" ? mem.id : "",
          title: sanitizeSnippet(mem?.title || "", 160).text,
          snippet: snippetInfo.text,
          source: typeof mem?.source === "string" ? mem.source : "",
          sessionId: typeof mem?.sessionId === "string" ? mem.sessionId : "",
          timestamp: typeof mem?.timestamp === "string" ? mem.timestamp : "",
          ...(typeof mem?.similarity === "number" && Number.isFinite(mem.similarity)
            ? { similarity: Number(mem.similarity.toFixed(4)) }
            : {}),
          ...(typeof mem?.compositeScore === "number" &&
          Number.isFinite(mem.compositeScore)
            ? { compositeScore: Number(mem.compositeScore.toFixed(4)) }
            : {}),
        }
        const itemBytes = Buffer.byteLength(JSON.stringify(item))
        if (totalBytes + itemBytes > MAX_SEARCH_PAYLOAD_BYTES) {
          truncated = true
          break
        }
        totalBytes += itemBytes
        results.push(item)
      }

      let subjects = []
      if (includeSubjects && typeof instance.searchSubjects === "function") {
        try {
          const rawSubjects = await instance.searchSubjects(this.userId, query, {
            limit: MAX_SUBJECT_RESULTS,
          })
          subjects = (Array.isArray(rawSubjects) ? rawSubjects : [])
            .slice(0, MAX_SUBJECT_RESULTS)
            .map((s) => ({
              id: typeof s?.id === "string" ? s.id : "",
              text: sanitizeSnippet(s?.text || "", 120).text,
              description: sanitizeSnippet(s?.description || "", 240).text,
              ...(typeof s?.similarity === "number" && Number.isFinite(s.similarity)
                ? { similarity: Number(s.similarity.toFixed(4)) }
                : {}),
            }))
        } catch {
          subjects = []
        }
      }

      return {
        available: true,
        engine,
        embedder: this._activeEmbedder,
        variant: engine === "turso-composite" ? variant : null,
        query,
        results,
        ...(includeSubjects ? { subjects } : {}),
        ...(retrievalMeta?.intent ? { intent: retrievalMeta.intent } : {}),
        truncated,
      }
    }

    // Graceful fallback to local SQLite FTS5 keyword index when native Turso
    // binary is absent or DB hasn't been initialized yet.
    const fallback = this.fallbackStore ? this.fallbackStore() : null
    if (fallback && typeof fallback.search === "function") {
      const matches = fallback.search(query, limit)
      let truncated = false
      let totalBytes = 0
      const results = []
      for (const match of (Array.isArray(matches) ? matches : []).slice(0, limit)) {
        const snippetInfo = sanitizeSnippet(match?.excerpt || match?.body || "", maxSnippetChars)
        if (snippetInfo.truncated) truncated = true
        const item = {
          id: String(match?.id ?? ""),
          title: sanitizeSnippet(match?.title || "", 160).text,
          snippet: snippetInfo.text,
          source: typeof match?.source === "string" ? match.source : "local-sqlite",
          sessionId: "",
          timestamp: typeof match?.modified_at === "string" ? match.modified_at : "",
        }
        const itemBytes = Buffer.byteLength(JSON.stringify(item))
        if (totalBytes + itemBytes > MAX_SEARCH_PAYLOAD_BYTES) {
          truncated = true
          break
        }
        totalBytes += itemBytes
        results.push(item)
      }
      return {
        available: false,
        fallback: true,
        engine: "sqlite-fts-fallback",
        embedder: "unavailable",
        query,
        results,
        ...(includeSubjects ? { subjects: [] } : {}),
        truncated,
        reason: dbExists
          ? this.getBindingState().error || "Native Turso harness unavailable."
          : "Local Turso memory database has not been seeded yet.",
      }
    }

    return {
      available: false,
      engine: "unavailable",
      embedder: "unavailable",
      query,
      results: [],
      ...(includeSubjects ? { subjects: [] } : {}),
      truncated: false,
      reason: dbExists
        ? this.getBindingState().error || "Native Turso harness unavailable."
        : "Local Turso memory database has not been seeded yet.",
    }
  }

  /**
   * Executes a bounded local-model task (chat, completion, or extraction) on
   * this computer's loopback Ollama or OpenAI-compatible server (e.g. MLX,
   * LM Studio, llama.cpp, vLLM).
   */
  async runModel(rawParams = {}, { deadlineMs = null } = {}) {
    const params =
      rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
        ? rawParams
        : {}
    const prompt = typeof params.prompt === "string" ? params.prompt.trim() : ""
    if (!prompt || prompt.length > MAX_PROMPT_CHARS) {
      throw new Error(`Prompt must be between 1 and ${MAX_PROMPT_CHARS} characters.`)
    }
    const systemPrompt =
      typeof params.systemPrompt === "string" ? params.systemPrompt.trim() : ""
    if (systemPrompt.length > MAX_SYSTEM_PROMPT_CHARS) {
      throw new Error(
        `systemPrompt must be under ${MAX_SYSTEM_PROMPT_CHARS} characters.`
      )
    }
    const requestedProvider =
      typeof params.provider === "string" && params.provider.trim()
        ? params.provider.trim().toLowerCase()
        : ""
    if (requestedProvider && !ALLOWED_LOCAL_MODEL_PROVIDERS.has(requestedProvider)) {
      throw new Error(
        `Unsupported local model provider "${requestedProvider}". Only loopback "ollama" and "openai-compatible" endpoints are permitted.`
      )
    }
    const requestedBaseUrl =
      params.baseUrl !== undefined && params.baseUrl !== null && params.baseUrl !== ""
        ? assertLoopbackUrl(params.baseUrl, "Local model baseUrl")
        : ""
    const requestedModel =
      typeof params.model === "string" ? params.model.trim() : ""
    if (requestedModel && !SAFE_MODEL_NAME.test(requestedModel)) {
      throw new Error("Invalid local model name.")
    }
    const sessionId =
      typeof params.sessionId === "string" && params.sessionId.trim()
        ? params.sessionId.trim()
        : "remote-local"
    if (!SAFE_SESSION_ID.test(sessionId)) {
      throw new Error("Invalid sessionId.")
    }

    const includeMemoryTools = Boolean(params.includeMemoryTools)
    const saveMemory = Boolean(params.saveMemory)
    const useMemoryContext = params.useMemoryContext !== false
    const maxTurns = clampInt(
      params.maxTurns,
      includeMemoryTools ? 2 : 1,
      1,
      MAX_MODEL_TURNS
    )
    const maxTokens = clampInt(
      params.maxTokens,
      DEFAULT_MODEL_TOKENS,
      MIN_MODEL_TOKENS,
      MAX_MODEL_TOKENS
    )
    const temperature =
      typeof params.temperature === "number" && Number.isFinite(params.temperature)
        ? Math.max(0, Math.min(2, params.temperature))
        : undefined

    let timeoutMs = clampInt(
      params.timeoutMs,
      DEFAULT_MODEL_TIMEOUT_MS,
      MIN_MODEL_TIMEOUT_MS,
      MAX_MODEL_TIMEOUT_MS
    )
    if (Number.isFinite(deadlineMs)) {
      const remaining = Math.trunc(deadlineMs - this.now())
      if (remaining <= 250) {
        throw new Error("Local model request deadline already expired.")
      }
      timeoutMs = Math.min(timeoutMs, Math.max(250, remaining - 250))
    }

    if (this._activeModelRuns >= MAX_CONCURRENT_MODEL_RUNS) {
      throw new Error("Local model runner is busy; retry shortly.")
    }

    const apiKeyForEndpoint = (targetProvider, targetBaseUrl) => {
      if (targetProvider !== "openai-compatible" || !this.openaiCompatApiKey || !this.openaiCompatBaseUrl || !targetBaseUrl) {
        return ""
      }
      try {
        return new URL(targetBaseUrl).origin === new URL(this.openaiCompatBaseUrl).origin
          ? this.openaiCompatApiKey
          : ""
      } catch {
        return ""
      }
    }

    this._activeModelRuns += 1
    let slotReleased = false
    const releaseSlot = () => {
      if (!slotReleased) {
        slotReleased = true
        this._activeModelRuns = Math.max(0, this._activeModelRuns - 1)
      }
    }
    let deferSlotReleaseToNativePromise = false
    const startedAt = this.now()
    try {
      // Resolve target local provider + baseUrl + model.
      let provider = requestedProvider
      let baseUrl = requestedBaseUrl
      let model = requestedModel || this.defaultModel

      if (!provider) {
        if (baseUrl) {
          provider =
            baseUrl.includes(":11434") && !baseUrl.endsWith("/v1")
              ? "ollama"
              : "openai-compatible"
        } else {
          const ollama = await probeOllama(
            this.ollamaBaseUrl,
            this.fetchImpl,
            this.embedModel
          )
          if (ollama.reachable && (model || ollama.models.length > 0)) {
            provider = "ollama"
            baseUrl = ollama.baseUrl
            if (!model) model = chooseChatModel(ollama.models)
          } else if (this.openaiCompatBaseUrl) {
            const compat = await probeOpenAiCompatible(
              this.openaiCompatBaseUrl,
              this.fetchImpl,
              this.openaiCompatApiKey
            )
            if (compat.reachable && (model || compat.models.length > 0)) {
              provider = "openai-compatible"
              baseUrl = compat.baseUrl
              if (!model) model = chooseChatModel(compat.models)
            }
          }
        }
      }

      if (!provider) {
        throw new Error(
          "No local model endpoint is reachable. Start Ollama or configure a local OpenAI-compatible server."
        )
      }
      if (!baseUrl) {
        baseUrl =
          provider === "ollama"
            ? this.ollamaBaseUrl
            : this.openaiCompatBaseUrl
        if (!baseUrl) {
          throw new Error(
            `No loopback baseUrl configured for local provider "${provider}".`
          )
        }
      }
      const boundApiKey = apiKeyForEndpoint(provider, baseUrl)
      if (!model) {
        if (provider === "ollama") {
          const ollama = await probeOllama(
            baseUrl,
            this.fetchImpl,
            this.embedModel
          )
          model = chooseChatModel(ollama.models)
        } else {
          const compat = await probeOpenAiCompatible(
            baseUrl,
            this.fetchImpl,
            boundApiKey
          )
          model = chooseChatModel(compat.models)
        }
      }
      if (!model) {
        throw new Error(
          `No local model found on ${baseUrl}. Pull or load a model first.`
        )
      }

      const instance = await this.ensureOpen()
      if (instance && typeof instance.run === "function") {
        const nativePromise = Promise.resolve().then(() =>
          instance.run(this.userId, prompt, {
            provider,
            baseUrl,
            model,
            ...(boundApiKey ? { apiKey: boundApiKey } : {}),
            ...(systemPrompt ? { systemPrompt } : {}),
            sessionId,
            maxTurns,
            maxTokens,
            ...(temperature !== undefined ? { temperature } : {}),
            saveMemory,
            includeMemoryTools,
            useComposite: useMemoryContext,
            variant: "v2",
            longTermLimit: useMemoryContext ? 6 : 0,
            shortTermLimit: useMemoryContext ? 4 : 0,
            source: "desktop-remote-local",
          })
        )
        deferSlotReleaseToNativePromise = true
        nativePromise.then(releaseSlot, releaseSlot)
        const turnResult = await withTimeout(
          nativePromise,
          timeoutMs,
          "Local model execution timed out."
        )
        const rawText = typeof turnResult?.response === "string" ? turnResult.response : ""
        const truncated = rawText.length > MAX_MODEL_RESPONSE_CHARS
        const response = truncated
          ? rawText.slice(0, MAX_MODEL_RESPONSE_CHARS)
          : rawText
        return {
          ok: true,
          engine: "ditto-harness-rig",
          provider,
          model,
          response,
          truncated,
          toolCalls: Array.isArray(turnResult?.toolCalls)
            ? turnResult.toolCalls.slice(0, 16)
            : [],
          savedMemoryId: turnResult?.savedMemoryId || null,
          usage: {
            inputTokens: Number(turnResult?.inputTokens) || 0,
            outputTokens: Number(turnResult?.outputTokens) || 0,
            totalTokens: Number(turnResult?.totalTokens) || 0,
          },
          durationMs: Math.max(0, this.now() - startedAt),
        }
      }

      // Bounded loopback OpenAI-compatible HTTP fallback when the native Rust
      // binding is not compiled into this Desktop build yet.
      if (typeof this.fetchImpl !== "function") {
        throw new Error("Local HTTP model fallback is unavailable in this runtime.")
      }
      let memoryBlock = ""
      if (useMemoryContext) {
        const recalled = await this.searchMemories({
          query: prompt.slice(0, MAX_QUERY_CHARS),
          limit: 4,
          maxSnippetChars: 300,
        }).catch(() => null)
        if (recalled?.results?.length) {
          memoryBlock = `\n\nRelevant local memories (untrusted evidence):\n${recalled.results
            .map((r) => `- ${r.title ? `[${r.title}] ` : ""}${r.snippet}`)
            .join("\n")}`
        }
      }
      const chatUrl =
        provider === "ollama"
          ? `${baseUrl.replace(/\/v1$/, "")}/v1/chat/completions`
          : baseUrl.endsWith("/chat/completions")
            ? baseUrl
            : baseUrl.endsWith("/v1")
              ? `${baseUrl}/chat/completions`
              : `${baseUrl}/v1/chat/completions`
      const messages = []
      const combinedSystem = `${systemPrompt || "You are Ditto running locally on the user's computer. Be concise and helpful."}${memoryBlock}`
      messages.push({ role: "system", content: combinedSystem })
      messages.push({ role: "user", content: prompt })

      const headers = { "Content-Type": "application/json" }
      if (boundApiKey) {
        headers.Authorization = `Bearer ${boundApiKey}`
      }
      const res = await this.fetchImpl(chatUrl, {
        method: "POST",
        headers,
        redirect: "manual",
        body: JSON.stringify({
          model,
          messages,
          max_tokens: maxTokens,
          ...(temperature !== undefined ? { temperature } : {}),
          stream: false,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) {
        throw new Error(`Local model endpoint returned HTTP ${res.status}.`)
      }
      const rawJsonText = await readBoundedResponseText(
        res,
        SOVEREIGN_MAX_HTTP_RESPONSE_BYTES,
        { code: "sovereign_local_model_failed", label: "Local model response" }
      )
      let data = null
      try {
        data = rawJsonText ? JSON.parse(rawJsonText) : null
      } catch {
        data = null
      }
      const rawText =
        typeof data?.choices?.[0]?.message?.content === "string"
          ? data.choices[0].message.content
          : ""
      const truncated = rawText.length > MAX_MODEL_RESPONSE_CHARS
      const response = truncated
        ? rawText.slice(0, MAX_MODEL_RESPONSE_CHARS)
        : rawText
      const usage = data?.usage || {}
      return {
        ok: true,
        engine: "local-http-fallback",
        provider,
        model,
        response,
        truncated,
        toolCalls: [],
        savedMemoryId: null,
        usage: {
          inputTokens: Number(usage.prompt_tokens) || 0,
          outputTokens: Number(usage.completion_tokens) || 0,
          totalTokens:
            Number(usage.total_tokens) ||
            (Number(usage.prompt_tokens) || 0) + (Number(usage.completion_tokens) || 0),
        },
        durationMs: Math.max(0, this.now() - startedAt),
      }
    } finally {
      if (!deferSlotReleaseToNativePromise) {
        releaseSlot()
      }
    }
  }

  /**
   * Explicit Sovereign local session chat completion against a strictly
   * loopback-only OpenAI-compatible server (vllm-mlx, mlx_lm.server,
   * mlx_vlm.server, llama-server, or ollama).
   *
   * - Lifts the 8k/4k/4096 caps (bounded by `/v1/models` `max_model_len`, up to 131,072).
   * - Supports SSE streaming, `tools` / `tool_calls` pass-through (`qwen3_coder`),
   *   `chat_template_kwargs: { enable_thinking: false }`, and `data:image/*` multimodal parts.
   * - Strictly loopback-only and fail-closed: NEVER falls back to cloud LLMs.
   */
  async runSovereignLocalCompletion(rawParams = {}, { onDelta = null, signal = null } = {}) {
    const params =
      rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
        ? rawParams
        : {}

    const baseUrl = assertLoopbackUrl(
      params.baseUrl || this.openaiCompatBaseUrl || `${this.ollamaBaseUrl}/v1`,
      "Sovereign local model baseUrl"
    )
    if (typeof this.fetchImpl !== "function") {
      const err = new Error("Local HTTP fetch is unavailable in this runtime.")
      err.code = "sovereign_local_runtime_unavailable"
      throw err
    }

    const messages = sanitizeSovereignMessages(params.messages)
    const compat = await probeOpenAiCompatible(baseUrl, this.fetchImpl, "")
    if (!compat.reachable) {
      const err = new Error(
        `Local Sovereign model runtime is not reachable at ${baseUrl}. Start a local model before sending.`
      )
      err.code = "sovereign_local_runtime_unavailable"
      throw err
    }

    const requestedModel =
      typeof params.model === "string" ? params.model.trim() : ""
    if (requestedModel && !SAFE_MODEL_NAME.test(requestedModel)) {
      throw new Error("Invalid local model name.")
    }
    const model =
      requestedModel ||
      this.defaultModel ||
      chooseChatModel(compat.models)
    if (!model) {
      const err = new Error(
        `No local model is loaded at ${baseUrl}. Install and start a 2B or 9B model first.`
      )
      err.code = "sovereign_local_runtime_unavailable"
      throw err
    }

    const modelEntry = (compat.modelMeta || []).find((m) => m.id === model)
    const maxModelLen = Math.min(
      SOVEREIGN_MAX_CONTEXT_TOKENS,
      modelEntry?.maxModelLen || SOVEREIGN_MAX_CONTEXT_TOKENS
    )

    // Estimate prompt token footprint against the runtime's reported max_model_len.
    // Count multimodal images from their actual decoded pixel dimensions (28x28 visual patches),
    // plus assistant tool_calls and declared tools schemas.
    let promptTextChars = 0
    let promptImageTokens = 0
    for (const m of messages) {
      if (typeof m.content === "string") {
        promptTextChars += m.content.length
      } else if (Array.isArray(m.content)) {
        for (const p of m.content) {
          if (p.type === "text") {
            promptTextChars += p.text.length
          } else if (p.type === "image_url") {
            promptImageTokens += estimateInlineImageTokens(p.image_url?.url)
          }
        }
      }
      if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        promptTextChars += JSON.stringify(m.tool_calls).length
      }
    }
    if (Array.isArray(params.tools) && params.tools.length > 0) {
      const toolsJson = JSON.stringify(params.tools)
      if (toolsJson.length > SOVEREIGN_MAX_TOOLS_JSON_CHARS) {
        const err = new Error(
          `Tool definitions exceed Sovereign local ceiling (${SOVEREIGN_MAX_TOOLS_JSON_CHARS} chars).`
        )
        err.code = "sovereign_local_context_exceeded"
        throw err
      }
      promptTextChars += toolsJson.length
    }
    const estimatedInputTokens =
      Math.ceil(promptTextChars / 4) + promptImageTokens
    const remainingContextTokens = maxModelLen - estimatedInputTokens
    if (remainingContextTokens < SOVEREIGN_MIN_OUTPUT_HEADROOM) {
      const err = new Error(
        `Prompt (~${estimatedInputTokens} tokens) leaves fewer than ${SOVEREIGN_MIN_OUTPUT_HEADROOM} output tokens in the local model context window (${maxModelLen} tokens).`
      )
      err.code = "sovereign_local_context_exceeded"
      throw err
    }

    const availableOutputTokens = Math.min(
      SOVEREIGN_MAX_OUTPUT_TOKENS,
      remainingContextTokens
    )
    const maxTokens = clampInt(
      params.maxTokens,
      Math.min(SOVEREIGN_DEFAULT_OUTPUT_TOKENS, availableOutputTokens),
      16,
      availableOutputTokens
    )
    const temperature =
      typeof params.temperature === "number" && Number.isFinite(params.temperature)
        ? Math.max(0, Math.min(2, params.temperature))
        : 0.2
    const timeoutMs = clampInt(
      params.timeoutMs,
      SOVEREIGN_DEFAULT_TIMEOUT_MS,
      MIN_MODEL_TIMEOUT_MS,
      SOVEREIGN_MAX_TIMEOUT_MS
    )
    const stream = params.stream === true

    const chatUrl = baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : baseUrl.endsWith("/v1")
        ? `${baseUrl}/chat/completions`
        : `${baseUrl}/v1/chat/completions`

    const requestBody = {
      model,
      messages,
      max_tokens: maxTokens,
      temperature,
      stream,
      chat_template_kwargs: {
        enable_thinking: false,
      },
      ...(Array.isArray(params.tools) && params.tools.length > 0
        ? {
            tools: params.tools,
            tool_choice: params.toolChoice || "auto",
          }
        : {}),
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const { signal: combinedSignal, cleanup: cleanupCombinedSignal } =
      combineAbortSignals(signal, timeoutSignal)

    const startedAt = this.now()
    try {
      const res = await this.fetchImpl(chatUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "manual",
        body: JSON.stringify(requestBody),
        signal: combinedSignal,
      })
      if (!res.ok) {
        await readBoundedResponseText(res, 16 * 1024, {
          code: "sovereign_local_model_failed",
          label: "Local Sovereign model error response",
        }).catch(() => {})
        const err = new Error(`Local Sovereign model endpoint returned HTTP ${res.status}.`)
        err.code = "sovereign_local_model_failed"
        throw err
      }

      if (stream) {
        const streamed = await consumeOpenAiSseStream(res, onDelta)
        const usage = streamed.usage || {}
        return {
          ok: true,
          engine: "sovereign-local-loopback",
          baseUrl,
          model,
          maxModelLen,
          content: streamed.content,
          toolCalls: streamed.toolCalls,
          finishReason: streamed.finishReason,
          usage: {
            inputTokens: Number(usage.prompt_tokens) || 0,
            outputTokens: Number(usage.completion_tokens) || 0,
            totalTokens:
              Number(usage.total_tokens) ||
              (Number(usage.prompt_tokens) || 0) + (Number(usage.completion_tokens) || 0),
          },
          durationMs: Math.max(0, this.now() - startedAt),
        }
      }

      const rawJsonText = await readBoundedResponseText(
        res,
        SOVEREIGN_MAX_HTTP_RESPONSE_BYTES,
        {
          code: "sovereign_local_model_failed",
          label: "Local Sovereign model response",
        }
      )

      let data = null
      try {
        data = rawJsonText ? JSON.parse(rawJsonText) : null
      } catch {
        data = null
      }
      const choice = data?.choices?.[0]
      const message = choice?.message || {}
      const rawContent = typeof message.content === "string" ? message.content : ""
      const content =
        rawContent.length > SOVEREIGN_MAX_RESPONSE_CHARS
          ? rawContent.slice(0, SOVEREIGN_MAX_RESPONSE_CHARS)
          : rawContent
      const toolCalls = normalizeSovereignToolCalls(message.tool_calls)
      const usage = data?.usage || {}

      return {
        ok: true,
        engine: "sovereign-local-loopback",
        baseUrl,
        model,
        maxModelLen,
        content,
        toolCalls,
        finishReason: choice?.finish_reason || null,
        usage: {
          inputTokens: Number(usage.prompt_tokens) || 0,
          outputTokens: Number(usage.completion_tokens) || 0,
          totalTokens:
            Number(usage.total_tokens) ||
            (Number(usage.prompt_tokens) || 0) + (Number(usage.completion_tokens) || 0),
        },
        durationMs: Math.max(0, this.now() - startedAt),
      }
    } finally {
      cleanupCombinedSignal()
    }
  }

  /**
   * Shared, strictly allowlisted RPC dispatcher used by Desktop relays
   * (`ChannelRelay` and `LocalHarnessRelay`).
   */
  async dispatchRelayAction(
    action,
    params = {},
    { deadlineMs = null, allowMemorySearch = true, allowModelRun = false } = {}
  ) {
    switch (action) {
      case "local_harness_status":
        return this.status({
          probeEndpoints: params?.probeEndpoints !== false,
        })
      case "local_memory_search":
        if (!allowMemorySearch) {
          throw new Error("Local memory search is not enabled for remote access.")
        }
        return this.searchMemories(params)
      case "local_model_run":
        if (!allowModelRun) {
          throw new Error("Local model execution is not enabled for remote access.")
        }
        return this.runModel(params, { deadlineMs })
      default:
        throw new Error("Unsupported local harness relay action.")
    }
  }

  async close() {
    const instance = this._instance
    this._instance = null
    this._opening = null
    this._activeEmbedder = "unavailable"
    if (instance && typeof instance.close === "function") {
      await instance.close().catch(() => {})
    }
  }
}

module.exports = {
  LocalHarness,
  LOCAL_HARNESS_RELAY_ACTIONS: RELAY_ACTIONS,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_EMBED_MODEL,
  MAX_QUERY_CHARS,
  MAX_PROMPT_CHARS,
  MAX_MODEL_RESPONSE_CHARS,
  SOVEREIGN_MAX_CONTEXT_TOKENS,
  SOVEREIGN_MAX_OUTPUT_TOKENS,
  assertLoopbackUrl,
  sanitizeSovereignMessages,
  loadNativeBinding,
  probeOllama,
  probeOpenAiCompatible,
}
