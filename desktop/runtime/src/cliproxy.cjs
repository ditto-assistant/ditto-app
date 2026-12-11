"use strict"

const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { parse } = require("smol-toml")

/**
 * Local CLIProxy detection, ported from heyditto-cli src/agents/cliproxy.ts.
 *
 * CLIProxy (CLIProxyAPI / EasyCLIProxyAPI) serves OpenAI- and Anthropic-shaped
 * endpoints on loopback, backed by the person's own Claude, ChatGPT and Gemini
 * subscriptions. When it is running, coding jobs can use it instead of Ditto
 * Router credits.
 *
 * Unlike the CLI, detection never throws: it returns a public `status` that is
 * safe to show in UI, logs and relay responses, plus a separate `proxy` with
 * the access key only when the proxy is ready. Only the API access key is
 * read from the configuration; OAuth, provider and management credentials in
 * the same file are never touched.
 */

const DEFAULT_BASE_URL = "http://127.0.0.1:8317/v1"
const PROBE_TIMEOUT_MS = 5_000
const MAX_MODELS = 200
const SAFE_MODEL_ID = /^[A-Za-z0-9._:/@-]{1,128}$/

/** Deliberately no public/LAN destinations, embedded credentials or redirects. */
function cliProxyBaseUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(
      "CLIProxy URL must be an http(s) loopback URL, such as http://127.0.0.1:8317/v1"
    )
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/", "/v1", "/v1/"].includes(url.pathname)
  ) {
    throw new Error(
      "CLIProxy requires a loopback URL with no credentials, query or fragment, ending in /v1 or /"
    )
  }
  // Pin localhost rather than resolving it through potentially modified DNS.
  if (url.hostname === "localhost") url.hostname = "127.0.0.1"
  url.pathname = "/v1"
  return url.toString().replace(/\/$/, "")
}

/** EasyCLIProxyAPI's config.toml locations (com.cpa.gui), or CLIPROXY_CONFIG. */
function cliProxyConfigPaths(
  env = process.env,
  platform = process.platform,
  home = os.homedir()
) {
  if (env.CLIPROXY_CONFIG) return [env.CLIPROXY_CONFIG]
  if (platform === "darwin")
    return [
      path.join(home, "Library", "Application Support", "com.cpa.gui", "config.toml"),
    ]
  if (platform === "win32")
    return [
      path.join(
        env.APPDATA || path.join(home, "AppData", "Roaming"),
        "com.cpa.gui",
        "config.toml"
      ),
    ]
  return [
    path.join(
      env.XDG_DATA_HOME || path.join(home, ".local", "share"),
      "com.cpa.gui",
      "config.toml"
    ),
    path.join(
      env.XDG_CONFIG_HOME || path.join(home, ".config"),
      "com.cpa.gui",
      "config.toml"
    ),
  ]
}

function publicStatus(state, fields) {
  return Object.freeze({
    state,
    available: state === "ready",
    baseUrl: fields.baseUrl ?? null,
    source: fields.source ?? null,
    models: Object.freeze([...(fields.models ?? [])]),
    detail: fields.detail,
  })
}

/**
 * Detect a local CLIProxy.
 *
 * States: "ready" (models listed with a working key), "unreachable" (nothing
 * answering on the loopback address), "no_key" (something answers but no
 * access key was found), "unauthorized" (the key was rejected), "empty" (no
 * provider connected in the proxy), "invalid" (not a CLIProxy model catalog)
 * and "misconfigured" (unreadable config or a non-loopback URL).
 */
async function resolveCliProxy({
  url,
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
  readFile = (file) => fsp.readFile(file, "utf8"),
  fetchImpl = globalThis.fetch,
  timeoutMs = PROBE_TIMEOUT_MS,
} = {}) {
  const explicitUrl = url || env.CLIPROXY_BASE_URL
  let config
  if (!(explicitUrl && env.CLIPROXY_API_KEY)) {
    for (const file of cliProxyConfigPaths(env, platform, home)) {
      try {
        config = parse(await readFile(file))
        break
      } catch (error) {
        if (error?.code === "ENOENT" && !env.CLIPROXY_CONFIG) continue
        return {
          status: publicStatus("misconfigured", {
            detail:
              "Could not read the CLIProxy configuration; check CLIPROXY_CONFIG or set CLIPROXY_BASE_URL and CLIPROXY_API_KEY.",
          }),
          proxy: null,
        }
      }
    }
  }
  let detectedUrl
  if (config) {
    const port = config.port
    const host = config.host === "::1" ? "[::1]" : config.host || "127.0.0.1"
    if (
      typeof host === "string" &&
      typeof port === "number" &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535
    ) {
      try {
        detectedUrl = cliProxyBaseUrl(`http://${host}:${port}`)
      } catch {
        // A LAN-configured proxy is not eligible for auto-discovery.
      }
    }
  }
  const source = url
    ? "explicit"
    : env.CLIPROXY_BASE_URL
      ? "env"
      : detectedUrl
        ? "config"
        : "default"
  let baseUrl
  try {
    baseUrl = cliProxyBaseUrl(explicitUrl || detectedUrl || DEFAULT_BASE_URL)
  } catch (error) {
    return {
      status: publicStatus("misconfigured", { source, detail: error.message }),
      proxy: null,
    }
  }
  const keys = config?.["api-keys"]
  // EasyCLIProxyAPI also writes annotated entries as [[api-keys]] tables; only
  // their access-key field matters. A key is trusted only for the URL that
  // came from the same configuration.
  const detectedKey =
    detectedUrl === baseUrl && Array.isArray(keys)
      ? keys
          .map((entry) =>
            typeof entry === "string"
              ? entry
              : entry && typeof entry === "object" && typeof entry.key === "string"
                ? entry.key
                : undefined
          )
          .find((key) => typeof key === "string" && Boolean(key.trim()))
      : undefined
  const rawKey = env.CLIPROXY_API_KEY || detectedKey || ""
  const apiKey = /[\r\n\0]/.test(rawKey) ? "" : rawKey.trim()

  let response
  try {
    response = await fetchImpl(`${baseUrl}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    return {
      status: publicStatus("unreachable", {
        baseUrl,
        source,
        detail: `CLIProxy is not running at ${baseUrl}.`,
      }),
      proxy: null,
    }
  }
  if (!apiKey) {
    await response.body?.cancel?.()
    return {
      status: publicStatus("no_key", {
        baseUrl,
        source,
        detail:
          "CLIProxy is running, but no API access key was found; add one in EasyCLIProxyAPI or set CLIPROXY_API_KEY.",
      }),
      proxy: null,
    }
  }
  if (!response.ok) {
    await response.body?.cancel?.()
    return {
      status: publicStatus(
        response.status === 401 || response.status === 403 ? "unauthorized" : "invalid",
        {
          baseUrl,
          source,
          detail: `CLIProxy model check failed (HTTP ${response.status}); check its API access key and provider setup.`,
        }
      ),
      proxy: null,
    }
  }
  let data
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (data?.object !== "list" || !Array.isArray(data.data)) {
    return {
      status: publicStatus("invalid", {
        baseUrl,
        source,
        detail: "CLIProxy returned an invalid model catalog.",
      }),
      proxy: null,
    }
  }
  const models = [
    ...new Set(
      data.data.flatMap((model) =>
        typeof model?.id === "string" && SAFE_MODEL_ID.test(model.id) ? [model.id] : []
      )
    ),
  ].slice(0, MAX_MODELS)
  if (!models.length) {
    return {
      status: publicStatus("empty", {
        baseUrl,
        source,
        detail: "CLIProxy has no models; connect a provider in the proxy first.",
      }),
      proxy: null,
    }
  }
  return {
    status: publicStatus("ready", {
      baseUrl,
      source,
      models,
      detail: `CLIProxy is serving ${models.length} model${models.length === 1 ? "" : "s"}.`,
    }),
    proxy: Object.freeze({ baseUrl, apiKey, models: Object.freeze(models) }),
  }
}

/**
 * The model a harness should request through CLIProxy: the requested one if
 * the proxy lists it, otherwise the first id matching the harness's pattern.
 * Returns null instead of throwing so callers can fall back.
 */
/**
 * The model a job gets from the proxy: the requested one if the proxy serves
 * it, else the newest model matching the first `prefer` pattern that has any
 * (numeric-aware, so claude-sonnet-5-5 beats claude-sonnet-4-6), else the
 * first model matching `modelPattern`. The proxy's list order is arbitrary,
 * so without a preference a job could land on an unexpected model.
 */
function cliProxyModel(models, modelPattern, requested, prefer = []) {
  if (requested) return models.includes(requested) ? requested : null
  const eligible = models.filter((id) => modelPattern.test(id))
  for (const pattern of prefer) {
    const matches = eligible.filter((id) => pattern.test(id))
    if (matches.length)
      return matches.sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0]
  }
  return eligible[0] ?? null
}

module.exports = {
  DEFAULT_BASE_URL,
  cliProxyBaseUrl,
  cliProxyConfigPaths,
  cliProxyModel,
  resolveCliProxy,
}
