const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const DEFAULT_PORT = 8317
const DEFAULT_BASE_URL = `http://127.0.0.1:${DEFAULT_PORT}/v1`
const STATUS_TIMEOUT_MS = 2000
const LAUNCH_TIMEOUT_MS = 5000

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

const PROVIDER_LABELS = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  meta: "Meta",
  antigravity: "Antigravity",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  qwen: "Qwen",
  cohere: "Cohere",
}

function isLoopbackHost(hostname) {
  const normalized = String(hostname || "")
    .trim()
    .toLowerCase()
  return LOOPBACK_HOSTS.has(normalized)
}

/**
 * Validates and normalizes a CLIProxy base URL.
 * Rejects any non-loopback host, embedded credentials, or non-http(s) scheme.
 */
function parseLoopbackBaseUrl(raw) {
  if (!raw || typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  if (parsed.username || parsed.password) return null
  if (!isLoopbackHost(parsed.hostname)) return null

  const normalizedHost =
    parsed.hostname.toLowerCase() === "localhost"
      ? "127.0.0.1"
      : parsed.hostname
  const port = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:"
      ? 443
      : 80
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null

  const cleanPath = parsed.pathname.replace(/\/+$/, "")
  const v1Path = cleanPath.endsWith("/v1")
    ? cleanPath
    : cleanPath
      ? `${cleanPath}/v1`
      : "/v1"
  const rootPath = v1Path.replace(/\/v1$/, "")

  const hostForUrl = normalizedHost.includes(":")
    ? `[${normalizedHost.replace(/^\[|\]$/g, "")}]`
    : normalizedHost
  const origin = `${parsed.protocol}//${hostForUrl}:${port}`

  return {
    baseUrl: `${origin}${v1Path}`,
    apiRoot: `${origin}${rootPath}`,
    port,
  }
}

function stripInlineComment(line) {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    const prev = i > 0 ? line[i - 1] : ""
    const canOpenQuote = i === 0 || /[\s=:,[-]/u.test(prev)
    if (ch === "'" && !inDouble) {
      if (inSingle) inSingle = false
      else if (canOpenQuote) inSingle = true
    } else if (ch === '"' && !inSingle && prev !== "\\") {
      if (inDouble) inDouble = false
      else if (canOpenQuote) inDouble = true
    } else if (ch === "#" && !inSingle && !inDouble) {
      return line.slice(0, i)
    }
  }
  return line
}

function unquote(value) {
  const trimmed = String(value || "").trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/**
 * Lightweight, safe parser for EasyCLIProxyAPI TOML config.
 * Extracts `host`, `port`, and first API key from `api-keys = [...]` or `[[api-keys]]`.
 */
function parseTomlConfig(content) {
  const result = { host: null, port: null, apiKey: null }
  const lines = String(content || "").split(/\r?\n/)
  let section = ""
  let inApiKeysArray = false

  for (const rawLine of lines) {
    const line = stripInlineComment(rawLine).trim()
    if (!line) continue

    if (inApiKeysArray) {
      if (!result.apiKey) {
        const match = /["']([^"']+)["']/.exec(line)
        if (match && match[1].trim()) result.apiKey = match[1].trim()
      }
      if (line.includes("]")) inApiKeysArray = false
      continue
    }

    const arrayTable = /^\[\[\s*([^\]]+?)\s*\]\]$/.exec(line)
    if (arrayTable) {
      section = arrayTable[1].trim().toLowerCase()
      continue
    }

    const table = /^\[\s*([^\]]+?)\s*\]$/.exec(line)
    if (table) {
      section = table[1].trim().toLowerCase()
      continue
    }

    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const val = kv[2].trim()

    if (!section) {
      if (key === "host") {
        const host = unquote(val)
        if (host) result.host = host
      } else if (key === "port") {
        const port = Number(unquote(val))
        if (Number.isInteger(port) && port >= 1 && port <= 65535)
          result.port = port
      } else if (key === "api-keys" || key === "api_keys") {
        if (val.startsWith("[")) {
          const match = /["']([^"']+)["']/.exec(val)
          if (match && match[1].trim() && !result.apiKey) {
            result.apiKey = match[1].trim()
          }
          if (!val.includes("]")) inApiKeysArray = true
        }
      }
    } else if (
      (section === "api-keys" || section === "api_keys") &&
      key === "key" &&
      !result.apiKey
    ) {
      const apiKey = unquote(val)
      if (apiKey) result.apiKey = apiKey
    }
  }

  return result
}

/**
 * Lightweight, safe parser for CLIProxyAPI YAML config (`~/.cli-proxy-api/config.yaml`).
 */
function parseYamlConfig(content) {
  const result = { host: null, port: null, apiKey: null }
  const lines = String(content || "").split(/\r?\n/)
  let inApiKeys = false

  for (const rawLine of lines) {
    const line = stripInlineComment(rawLine)
    const trimmed = line.trim()
    if (!trimmed) continue

    const indent = line.length - line.trimStart().length
    if (inApiKeys) {
      if (indent === 0 && !trimmed.startsWith("-")) {
        inApiKeys = false
      } else if (!result.apiKey) {
        const listItem = /^-\s*(?:key\s*:\s*)?(.+)$/.exec(trimmed)
        if (listItem) {
          const val = unquote(listItem[1])
          if (val) result.apiKey = val
        }
      }
    }

    if (indent > 0) continue

    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const val = kv[2].trim()

    if (key === "host") {
      const host = unquote(val)
      if (host) result.host = host
    } else if (key === "port") {
      const port = Number(unquote(val))
      if (Number.isInteger(port) && port >= 1 && port <= 65535)
        result.port = port
    } else if (key === "api-keys" || key === "api_keys") {
      if (val.startsWith("[")) {
        const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,\]]+))/.exec(val.slice(1))
        const candidate = (match?.[1] || match?.[2] || match?.[3] || "").trim()
        if (candidate && !result.apiKey) {
          result.apiKey = candidate
        }
      } else if (!val) {
        inApiKeys = true
      }
    }
  }

  return result
}

function configCandidates({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
} = {}) {
  const candidates = []
  if (env.CLIPROXY_CONFIG && env.CLIPROXY_CONFIG.trim()) {
    const customPath = env.CLIPROXY_CONFIG.trim()
    const format = /\.ya?ml$/i.test(customPath) ? "yaml" : "toml"
    candidates.push({ file: customPath, format })
  }

  if (platform === "darwin") {
    candidates.push({
      file: path.join(
        home,
        "Library",
        "Application Support",
        "com.cpa.gui",
        "config.toml"
      ),
      format: "toml",
    })
  } else if (platform === "win32") {
    if (env.APPDATA) {
      candidates.push({
        file: path.join(env.APPDATA, "com.cpa.gui", "config.toml"),
        format: "toml",
      })
    }
  } else {
    const xdgData = env.XDG_DATA_HOME || path.join(home, ".local", "share")
    const xdgConfig = env.XDG_CONFIG_HOME || path.join(home, ".config")
    candidates.push({
      file: path.join(xdgData, "com.cpa.gui", "config.toml"),
      format: "toml",
    })
    candidates.push({
      file: path.join(xdgConfig, "com.cpa.gui", "config.toml"),
      format: "toml",
    })
  }

  candidates.push({
    file: path.join(home, ".cli-proxy-api", "config.yaml"),
    format: "yaml",
  })
  candidates.push({
    file: path.join(home, ".cli-proxy-api", "config.yml"),
    format: "yaml",
  })
  return candidates
}

function resolveCliProxyConfig({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  readFileSync = fs.readFileSync,
  existsSync = fs.existsSync,
} = {}) {
  let fileConfig = null
  for (const candidate of configCandidates({ platform, env, home })) {
    try {
      if (!existsSync(candidate.file)) continue
      const content = readFileSync(candidate.file, "utf8")
      fileConfig =
        candidate.format === "yaml"
          ? parseYamlConfig(content)
          : parseTomlConfig(content)
      break
    } catch {
      /* Ignore unreadable config candidates. */
    }
  }

  let parsedUrl = null
  if (env.CLIPROXY_BASE_URL && env.CLIPROXY_BASE_URL.trim()) {
    parsedUrl = parseLoopbackBaseUrl(env.CLIPROXY_BASE_URL)
    if (!parsedUrl) {
      return {
        rejected: true,
        reason: "CLIProxy URL must be a loopback address.",
        baseUrl: null,
        apiRoot: null,
        port: null,
        apiKey: null,
      }
    }
  } else if (fileConfig && (fileConfig.host || fileConfig.port)) {
    const rawHost = (fileConfig.host || "127.0.0.1").trim()
    const effectiveHost =
      rawHost === "0.0.0.0" || rawHost === "::" || rawHost === ""
        ? "127.0.0.1"
        : rawHost
    const port = fileConfig.port || DEFAULT_PORT
    const hostForUrl = effectiveHost.includes(":")
      ? `[${effectiveHost.replace(/^\[|\]$/g, "")}]`
      : effectiveHost
    parsedUrl = parseLoopbackBaseUrl(`http://${hostForUrl}:${port}/v1`)
    if (!parsedUrl) {
      return {
        rejected: true,
        reason: "CLIProxy config host must be a loopback address.",
        baseUrl: null,
        apiRoot: null,
        port: null,
        apiKey: null,
      }
    }
  } else {
    parsedUrl = parseLoopbackBaseUrl(DEFAULT_BASE_URL)
  }

  const apiKey =
    (env.CLIPROXY_API_KEY && env.CLIPROXY_API_KEY.trim()) ||
    fileConfig?.apiKey ||
    null

  return {
    rejected: false,
    baseUrl: parsedUrl.baseUrl,
    apiRoot: parsedUrl.apiRoot,
    port: parsedUrl.port,
    apiKey,
  }
}

function inferProviderId(model) {
  const ownedBy = String(model?.owned_by || "")
    .trim()
    .toLowerCase()
  if (ownedBy && ownedBy !== "system" && ownedBy !== "unknown") {
    if (ownedBy.includes("anthropic") || ownedBy.includes("claude"))
      return "anthropic"
    if (ownedBy.includes("openai")) return "openai"
    if (ownedBy.includes("google") || ownedBy.includes("gemini"))
      return "google"
    if (ownedBy.includes("xai") || ownedBy.includes("x.ai")) return "xai"
    if (ownedBy.includes("meta") || ownedBy.includes("llama")) return "meta"
    if (ownedBy.includes("antigravity")) return "antigravity"
    return ownedBy
  }
  const id = String(model?.id || "")
    .trim()
    .toLowerCase()
  if (id.startsWith("claude-") || id.includes("/claude-")) return "anthropic"
  if (
    id.startsWith("gpt-") ||
    id.startsWith("o1") ||
    id.startsWith("o3") ||
    id.startsWith("o4") ||
    id.startsWith("codex") ||
    id.includes("/gpt-")
  )
    return "openai"
  if (id.startsWith("grok-") || id.includes("/grok-")) return "xai"
  if (id.startsWith("gemini-") || id.includes("/gemini-")) return "google"
  if (id.startsWith("muse-") || id.startsWith("llama-")) return "meta"
  return "other"
}

function providerLabel(id) {
  if (PROVIDER_LABELS[id]) return PROVIDER_LABELS[id]
  if (!id) return "Other"
  return id.charAt(0).toUpperCase() + id.slice(1)
}

function groupDiscoveredProviders(models) {
  const byProvider = new Map()
  for (const model of models) {
    const id = inferProviderId(model)
    let bucket = byProvider.get(id)
    if (!bucket) {
      bucket = {
        id,
        label: providerLabel(id),
        modelCount: 0,
        sampleModels: [],
      }
      byProvider.set(id, bucket)
    }
    bucket.modelCount += 1
    if (bucket.sampleModels.length < 4 && model?.id) {
      bucket.sampleModels.push(String(model.id))
    }
  }
  return [...byProvider.values()].sort((a, b) => b.modelCount - a.modelCount)
}

function matchesEngineModel(engineId, model) {
  const id = String(model?.id || "")
    .trim()
    .toLowerCase()
  const provider = inferProviderId(model)
  if (!id) return false
  if (engineId === "claude") {
    return (
      provider === "anthropic" ||
      id.startsWith("claude-") ||
      id.includes("/claude-")
    )
  }
  if (engineId === "codex") {
    return (
      provider === "openai" ||
      id.startsWith("gpt-") ||
      id.startsWith("o3") ||
      id.startsWith("o4") ||
      id.startsWith("codex") ||
      id.includes("/gpt-")
    )
  }
  if (engineId === "grok") {
    return (
      provider === "xai" || id.startsWith("grok-") || id.includes("/grok-")
    )
  }
  if (engineId === "pi") return true
  return false
}

function pickPreferredModel(models, engineId) {
  const matching = (models || []).filter((m) => matchesEngineModel(engineId, m))
  if (matching.length === 0) return null
  const ids = matching.map((m) => String(m.id))
  const preferences =
    engineId === "claude"
      ? ["claude-sonnet", "claude-opus", "claude-"]
      : engineId === "codex"
        ? ["gpt-5", "codex", "o4", "o3", "gpt-4"]
        : engineId === "grok"
          ? ["grok-4", "grok-3", "grok-"]
          : [
              "claude-sonnet",
              "claude-opus",
              "gpt-5",
              "codex",
              "gemini-2.5",
              "grok-",
            ]
  for (const needle of preferences) {
    const found = ids.find((id) => id.toLowerCase().includes(needle))
    if (found) return found
  }
  return ids[0]
}

function engineCliProxyCoverage(detection, engineId) {
  if (!detection || detection.state !== "ready") {
    return { available: false, modelCount: 0 }
  }
  if (engineId === "cursor" || engineId === "grok") {
    return { available: false, modelCount: 0 }
  }
  const matching = (detection.models || []).filter((m) =>
    matchesEngineModel(engineId, m)
  )
  if (matching.length === 0) {
    return { available: false, modelCount: 0 }
  }
  const provider =
    engineId === "pi"
      ? detection.providers?.[0]?.label || "CLIProxy"
      : providerLabel(inferProviderId(matching[0]))
  return {
    available: true,
    provider,
    modelCount: matching.length,
  }
}

/**
 * Returns a sanitized summary safe for IPC / renderer consumption.
 * NEVER includes apiKey or secrets.
 */
function sanitizeCliProxyStatus(detection) {
  if (!detection) {
    return {
      state: "unavailable",
      available: false,
      baseUrl: DEFAULT_BASE_URL,
      port: DEFAULT_PORT,
      modelCount: 0,
      providers: [],
    }
  }
  return {
    state: detection.state,
    available: detection.state === "ready",
    baseUrl: detection.baseUrl || DEFAULT_BASE_URL,
    port: detection.port || DEFAULT_PORT,
    modelCount: detection.modelCount || 0,
    providers: Array.isArray(detection.providers) ? detection.providers : [],
    ...(detection.detail ? { detail: detection.detail } : {}),
  }
}

/**
 * Probes local CLIProxy on loopback.
 * Returned object includes `apiKey` and `models` for internal main/runtime use ONLY;
 * always pass through `sanitizeCliProxyStatus()` before sending over IPC.
 */
async function detectCliProxy({
  timeoutMs = STATUS_TIMEOUT_MS,
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  fetchImpl = globalThis.fetch,
  readFileSync = fs.readFileSync,
  existsSync = fs.existsSync,
} = {}) {
  const config = resolveCliProxyConfig({
    platform,
    env,
    home,
    readFileSync,
    existsSync,
  })
  if (config.rejected || !config.baseUrl) {
    return {
      state: "unavailable",
      available: false,
      baseUrl: DEFAULT_BASE_URL,
      apiRoot: `http://127.0.0.1:${DEFAULT_PORT}`,
      port: DEFAULT_PORT,
      modelCount: 0,
      providers: [],
      models: [],
      apiKey: null,
      detail: config.reason || "CLIProxy is not configured for loopback.",
    }
  }

  const headers = { Accept: "application/json" }
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`
  }

  try {
    const response = await fetchImpl(`${config.baseUrl}/models`, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (response.status === 401 || response.status === 403) {
      return {
        state: "auth_required",
        available: false,
        baseUrl: config.baseUrl,
        apiRoot: config.apiRoot,
        port: config.port,
        modelCount: 0,
        providers: [],
        models: [],
        apiKey: null,
        detail: `CLIProxy detected on localhost:${config.port}, but an API key is required.`,
      }
    }

    if (!response.ok) {
      return {
        state: "unavailable",
        available: false,
        baseUrl: config.baseUrl,
        apiRoot: config.apiRoot,
        port: config.port,
        modelCount: 0,
        providers: [],
        models: [],
        apiKey: null,
      }
    }

    const payload = await response.json()
    const rawModels = Array.isArray(payload?.data) ? payload.data : []
    const models = rawModels
      .filter((item) => item && typeof item.id === "string" && item.id.trim())
      .map((item) => ({
        id: item.id.trim(),
        owned_by: typeof item.owned_by === "string" ? item.owned_by.trim() : "",
      }))

    const providers = groupDiscoveredProviders(models)
    return {
      state: "ready",
      available: true,
      baseUrl: config.baseUrl,
      apiRoot: config.apiRoot,
      port: config.port,
      modelCount: models.length,
      providers,
      models,
      apiKey: config.apiKey,
    }
  } catch {
    return {
      state: "unavailable",
      available: false,
      baseUrl: config.baseUrl,
      apiRoot: config.apiRoot,
      port: config.port,
      modelCount: 0,
      providers: [],
      models: [],
      apiKey: null,
    }
  }
}

/**
 * Computes environment variable overrides to route a local CLI provider through CLIProxy.
 * Returns `{ env, unset }` or `null` when CLIProxy is not applicable for this provider.
 */
function cliProxyEnvForProvider(provider, detection, env = process.env) {
  if (!detection || detection.state !== "ready") return null
  const coverage = engineCliProxyCoverage(detection, provider)
  if (!coverage.available) return null

  const token = detection.apiKey || "cliproxy"
  if (provider === "claude") {
    const model = pickPreferredModel(detection.models, "claude")
    return {
      env: {
        ANTHROPIC_BASE_URL: detection.apiRoot,
        ANTHROPIC_AUTH_TOKEN: token,
        ...(model ? { ANTHROPIC_MODEL: model } : {}),
      },
      unset: ["ANTHROPIC_API_KEY"],
    }
  }

  if (provider === "codex") {
    // Codex ignores OPENAI_BASE_URL when a ChatGPT login exists; pass -c overrides
    // via T3CODE_CODEX_LAUNCH_ARGS without modifying ~/.codex/config.toml.
    const existingLaunchArgs =
      typeof env?.T3CODE_CODEX_LAUNCH_ARGS === "string"
        ? env.T3CODE_CODEX_LAUNCH_ARGS.trim()
        : ""
    const launchArgs = [
      existingLaunchArgs,
      '-c model_provider="cliproxy"',
      '-c model_providers.cliproxy.name="CLIProxy"',
      `-c model_providers.cliproxy.base_url="${detection.baseUrl}"`,
      '-c model_providers.cliproxy.env_key="CLIPROXY_API_KEY"',
      '-c model_providers.cliproxy.wire_api="responses"',
    ]
      .filter(Boolean)
      .join(" ")
    return {
      env: {
        CLIPROXY_API_KEY: token,
        T3CODE_CODEX_LAUNCH_ARGS: launchArgs,
      },
      unset: [],
    }
  }

  return null
}

module.exports = {
  DEFAULT_PORT,
  DEFAULT_BASE_URL,
  STATUS_TIMEOUT_MS,
  LAUNCH_TIMEOUT_MS,
  parseLoopbackBaseUrl,
  parseTomlConfig,
  parseYamlConfig,
  resolveCliProxyConfig,
  inferProviderId,
  groupDiscoveredProviders,
  engineCliProxyCoverage,
  pickPreferredModel,
  sanitizeCliProxyStatus,
  detectCliProxy,
  cliProxyEnvForProvider,
}
