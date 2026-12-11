"use strict"

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { CLIPROXY_KEY_ENV, dittoEnvUnset, envPlan } = require("./harness-env.cjs")
const { CLIPROXY_PROVIDER_ID } = require("./harness-launch.cjs")

/** Env var the vendored CodexAdapter reads extra `codex app-server` args from. */
const CODEX_LAUNCH_ARGS_ENV = "T3CODE_CODEX_LAUNCH_ARGS"

/**
 * One declarative list of the local coding harnesses Ditto Desktop knows about.
 *
 * Each entry says how to find the CLI, which runtime drives it, whether the
 * job dispatcher may run it unattended, and how its inference is routed. The
 * module is pure: callers pass platform, env, home and an `exists` check, so
 * tests and the vm-loaded provider fixtures stay in control of discovery.
 *
 * Runtimes:
 * - "t3-provider": the vendored T3 adapter worker (desktop-provider-worker.mjs)
 *   that code-providers.cjs spawns: Claude, Codex, Cursor and Grok.
 * - "cli": the CLI's own non-interactive JSON mode, driven by cli-harness.cjs:
 *   OpenCode and Pi.
 *
 * Inference plans. Every dispatchable entry has `subscriptionEnv({ model, env })`
 * and, when CLIProxy can serve it, `cliproxy.env({ proxy, model, env })`. Both
 * return `{ set, unset }` for code-providers.applyEnvPlan. Both routes remove
 * the Ditto Router wiring a `heyditto <harness>` launch leaves in the
 * environment (harness-env.cjs, dittoEnvUnset), so a dispatched job never
 * bills Ditto credits. A CLIProxy plan carries the proxy key only in
 * CLIPROXY_API_KEY; configs and argv name that variable instead of the key.
 *
 * `aliases` accept the backend agentjobs harness names (pkg/services/agentjobs
 * harness.go), so the workflow engine can send its own ids.
 */

const CLAUDE_CLIPROXY_UNSET = Object.freeze([
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_CUSTOM_HEADERS",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
])

// Values written into argv or a config file: a CLIProxy URL or model id that
// can never break out of a TOML or JSON string.
const PLAIN_VALUE = /^[A-Za-z0-9._:/@[\]-]{1,256}$/

function plain(value, label) {
  if (typeof value !== "string" || !PLAIN_VALUE.test(value))
    throw new Error(`CLIProxy ${label} is not a plain value.`)
  return value
}

function proxyKey(proxy) {
  if (typeof proxy?.apiKey !== "string" || !proxy.apiKey)
    throw new Error("CLIProxy has no access key.")
  return proxy.apiKey
}

/** The API root Claude Code expects: CLIProxy serves /v1/messages under it. */
function apiRootOf(baseUrl) {
  return String(baseUrl)
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "")
}

/**
 * Port of heyditto-cli planClaude's local-inference branch (src/agents/claude.ts):
 * Bearer auth through ANTHROPIC_AUTH_TOKEN never triggers Claude Code's
 * interactive API-key prompt, and inherited gateway or cloud-provider
 * selectors cannot redirect this child away from the proxy.
 */
function claudeCliProxyEnv({ proxy, model, env = process.env }) {
  const set = {
    ANTHROPIC_BASE_URL: apiRootOf(proxy.baseUrl),
    ANTHROPIC_AUTH_TOKEN: proxy.apiKey,
    ANTHROPIC_MODEL: model,
  }
  // Intermediaries do not forward Claude Code's auto-mode classifier fields.
  if (env.CLAUDE_CODE_AUTO_MODE_SERVER === undefined)
    set.CLAUDE_CODE_AUTO_MODE_SERVER = "0"
  return envPlan(set, CLAUDE_CLIPROXY_UNSET, dittoEnvUnset(env))
}

/**
 * Port of heyditto-cli's native (`--mcp-only`) Claude environment: the CLI's
 * own login answers, and an inherited Router or gateway (for example from a
 * `heyditto claude` shell) can never turn a subscription job into a
 * Ditto-billed one.
 */
function claudeSubscriptionEnv({ model, env = process.env } = {}) {
  return envPlan(
    model ? { ANTHROPIC_MODEL: model } : {},
    [
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_CUSTOM_HEADERS",
      "ANTHROPIC_API_KEY",
      ...(model ? [] : ["ANTHROPIC_MODEL"]),
    ],
    dittoEnvUnset(env)
  )
}

/**
 * Codex config overrides that route `codex app-server` at CLIProxy, from
 * heyditto-cli planCodex with localInference: Codex ignores OPENAI_BASE_URL
 * while a ChatGPT login exists and only speaks the Responses wire, so the
 * proxy is a dedicated model provider whose key Codex reads from
 * CLIPROXY_API_KEY. Nothing is written to ~/.codex.
 */
function codexCliProxyArgs({ baseUrl, model }) {
  const override = (key, value) => `-c '${key}=${JSON.stringify(value)}'`
  return [
    override("model_provider", "cliproxy"),
    override("model_providers.cliproxy.name", "CLIProxy"),
    override("model_providers.cliproxy.base_url", plain(baseUrl, "URL")),
    override("model_providers.cliproxy.env_key", CLIPROXY_KEY_ENV),
    override("model_providers.cliproxy.wire_api", "responses"),
    override("model", plain(model, "model")),
  ].join(" ")
}

/**
 * The vendored CodexAdapter appends T3CODE_CODEX_LAUNCH_ARGS to
 * `codex app-server`, so the overrides reach Codex without a launch-scoped
 * CODEX_HOME: the person's own config, MCP servers and instructions still
 * load, and their ChatGPT login is never sent to the proxy.
 */
function codexCliProxyEnv({ proxy, model, env = process.env }) {
  return envPlan(
    {
      [CLIPROXY_KEY_ENV]: proxyKey(proxy),
      [CODEX_LAUNCH_ARGS_ENV]: codexCliProxyArgs({ baseUrl: proxy.baseUrl, model }),
    },
    dittoEnvUnset(env)
  )
}

/**
 * `heyditto codex` passes its Router provider as `-c` arguments and its keys
 * as DITTO_INFERENCE_API_KEY / DITTO_ROUTER_MCP_KEY; dittoEnvUnset removes
 * those, any OPENAI_* value that names Ditto, and T3 launch arguments that
 * name Ditto. The person's own OPENAI_API_KEY or CODEX_HOME stay. A model is
 * chosen through the adapter's model selection (code-providers.cjs).
 */
function codexSubscriptionEnv({ env = process.env } = {}) {
  return envPlan({}, dittoEnvUnset(env))
}

/**
 * Cursor's own service runs inference, so there is no CLIProxy route.
 * `heyditto cursor` adds only DITTO_ROUTER_MCP_KEY (its tools), which
 * dittoEnvUnset removes with the other Ditto launch variables.
 */
function cursorSubscriptionEnv({ env = process.env } = {}) {
  return envPlan({}, dittoEnvUnset(env))
}

/**
 * The CLIProxy part of a Grok launch. Grok only takes a custom model from
 * $GROK_HOME/config.toml, so code-providers.cjs adds GROK_HOME: a launch home
 * under the job's stateDir (harness-launch.cjs prepareGrokHome), never
 * ~/.grok, whose saved xAI login would otherwise beat these variables. As in
 * heyditto-cli planGrok, first-party housekeeping calls are pointed at the
 * proxy too, with the proxy key.
 */
function grokCliProxyEnv({ proxy, env = process.env }) {
  const key = proxyKey(proxy)
  return envPlan(
    {
      [CLIPROXY_KEY_ENV]: key,
      XAI_API_KEY: key,
      GROK_MODELS_BASE_URL: plain(proxy.baseUrl, "URL"),
      GROK_XAI_API_BASE_URL: apiRootOf(proxy.baseUrl),
    },
    ["GROK_HOME"],
    dittoEnvUnset(env)
  )
}

/**
 * `heyditto grok` exports GROK_HOME (a ditto-cli launch home), the gateway
 * URLs, XAI_API_KEY and DITTO_INFERENCE_API_KEY (both the endpoint key) and
 * DITTO_SESSION_ID. dittoEnvUnset removes all of them; the person's own
 * GROK_HOME and XAI_API_KEY stay, so Grok answers with their own login.
 */
function grokSubscriptionEnv({ env = process.env } = {}) {
  return envPlan({}, dittoEnvUnset(env))
}

/**
 * OPENCODE_CONFIG_CONTENT for CLIProxy, from heyditto-cli opencodeConfig with
 * localInference: an `@ai-sdk/openai-compatible` provider at the proxy's /v1
 * whose key OpenCode reads from `{env:CLIPROXY_API_KEY}`. OpenCode merges it
 * over the person's own config for this run only.
 */
function opencodeCliProxyConfig({ baseUrl, model }) {
  const id = plain(model, "model")
  return JSON.stringify({
    provider: {
      [CLIPROXY_PROVIDER_ID]: {
        npm: "@ai-sdk/openai-compatible",
        name: "CLIProxy",
        options: { baseURL: plain(baseUrl, "URL"), apiKey: `{env:${CLIPROXY_KEY_ENV}}` },
        models: { [id]: { name: id } },
      },
    },
    model: `${CLIPROXY_PROVIDER_ID}/${id}`,
    small_model: `${CLIPROXY_PROVIDER_ID}/${id}`,
  })
}

function opencodeCliProxyEnv({ proxy, model, env = process.env }) {
  return envPlan(
    {
      OPENCODE_CONFIG_CONTENT: opencodeCliProxyConfig({ baseUrl: proxy.baseUrl, model }),
      [CLIPROXY_KEY_ENV]: proxyKey(proxy),
    },
    dittoEnvUnset(env)
  )
}

/**
 * `heyditto opencode` routes through OPENCODE_CONFIG_CONTENT (a `ditto`
 * provider keyed by `{env:DITTO_INFERENCE_API_KEY}`); dittoEnvUnset removes
 * that content and the keys. Config content of the person's own stays.
 */
function opencodeSubscriptionEnv({ env = process.env } = {}) {
  return envPlan({}, dittoEnvUnset(env))
}

/**
 * Pi takes a custom OpenAI-compatible provider from models.json in its agent
 * dir. cli-harness.cjs points PI_CODING_AGENT_DIR at a launch dir under the
 * job's stateDir (harness-launch.cjs preparePiAgentDir), never ~/.pi, and
 * selects `--provider cliproxy`.
 */
function piCliProxyEnv({ proxy, env = process.env }) {
  return envPlan(
    { [CLIPROXY_KEY_ENV]: proxyKey(proxy) },
    ["PI_CODING_AGENT_DIR"],
    dittoEnvUnset(env)
  )
}

/**
 * Pi's own configured provider and login. Desktop's sandboxed Ditto Code Pi
 * exports its private agent dir as PI_CODING_AGENT_DIR and
 * DITTO_CODING_AGENT_DIR; that pair is removed so the CLI uses the person's.
 */
function piSubscriptionEnv({ env = process.env } = {}) {
  return envPlan({}, dittoEnvUnset(env))
}

// Model families each CLIProxy route can drive, minus media and review models.
const NOT_CHAT = "(?!.*(?:image|imagine|video|audio|realtime|tts|voice|transcribe|embedding|moderation|review|nano-banana))"
const CHAT_MODEL = new RegExp(`^${NOT_CHAT}(?:claude-|gpt-|o\\d|gemini-|grok-)`, "i")

// Defaults when a job names no model: a current general coding model, never
// whatever the proxy happens to list first (often a mini or image model).
const CLAUDE_PREFERENCE = Object.freeze([/^claude-sonnet-\d/i, /^claude-opus-\d/i])
const CHAT_PREFERENCE = Object.freeze([
  ...CLAUDE_PREFERENCE,
  /^gpt-\d/i,
  /^gemini-\d/i,
])

const HARNESSES = Object.freeze(
  [
    {
      id: "claude",
      name: "Claude Code",
      aliases: ["claude-code"],
      binary: "claude",
      runtime: "t3-provider",
      dispatch: true,
      subscription: "Claude subscription (sign in with `claude auth login`)",
      cliproxy: {
        protocol: "anthropic-messages",
        modelPattern: /^claude-/,
        prefer: CLAUDE_PREFERENCE,
        env: claudeCliProxyEnv,
      },
      subscriptionEnv: claudeSubscriptionEnv,
    },
    {
      id: "codex",
      name: "Codex",
      aliases: [],
      binary: "codex",
      runtime: "t3-provider",
      dispatch: true,
      subscription: "ChatGPT subscription (sign in with `codex login`)",
      cliproxy: {
        protocol: "openai-responses",
        modelPattern: new RegExp(`^${NOT_CHAT}(?:gpt-|o\\d|codex)`, "i"),
        prefer: [/^gpt-\d/i],
        env: codexCliProxyEnv,
      },
      subscriptionEnv: codexSubscriptionEnv,
    },
    {
      id: "cursor",
      name: "Cursor Agent",
      aliases: [],
      binary: "cursor-agent",
      runtime: "t3-provider",
      dispatch: true,
      subscription: "Cursor subscription (sign in with `cursor-agent login`)",
      // Cursor's own service runs inference; there is nothing to proxy.
      cliproxy: null,
      subscriptionEnv: cursorSubscriptionEnv,
    },
    {
      id: "grok",
      name: "Grok",
      aliases: [],
      binary: "grok",
      runtime: "t3-provider",
      dispatch: true,
      subscription: "xAI account (sign in with the Grok CLI)",
      cliproxy: {
        protocol: "openai-chat",
        modelPattern: new RegExp(`^${NOT_CHAT}grok-`, "i"),
        env: grokCliProxyEnv,
      },
      subscriptionEnv: grokSubscriptionEnv,
    },
    {
      id: "opencode",
      name: "OpenCode",
      aliases: [],
      binary: "opencode",
      runtime: "cli",
      dispatch: true,
      subscription: "OpenCode's configured providers (`opencode auth login`)",
      cliproxy: {
        protocol: "openai-chat",
        modelPattern: CHAT_MODEL,
        prefer: CHAT_PREFERENCE,
        env: opencodeCliProxyEnv,
      },
      subscriptionEnv: opencodeSubscriptionEnv,
    },
    {
      id: "pi",
      name: "Pi",
      aliases: [],
      binary: "pi",
      runtime: "cli",
      dispatch: true,
      subscription: "Pi's configured providers (`pi /login`)",
      cliproxy: {
        protocol: "openai-chat",
        modelPattern: CHAT_MODEL,
        prefer: CHAT_PREFERENCE,
        env: piCliProxyEnv,
      },
      subscriptionEnv: piSubscriptionEnv,
    },
  ].map((entry) => Object.freeze({ ...entry, aliases: Object.freeze(entry.aliases) }))
)

const BY_NAME = new Map(
  HARNESSES.flatMap((entry) => [entry.id, ...entry.aliases].map((name) => [name, entry]))
)

function resolveHarness(name) {
  if (typeof name !== "string") return null
  return BY_NAME.get(name.trim().toLowerCase()) ?? null
}

/** Harnesses the vendored T3 adapter worker drives (code-providers.cjs). */
function t3ProviderHarnesses() {
  return HARNESSES.filter((entry) => entry.runtime === "t3-provider")
}

/** Harnesses cli-harness.cjs drives through their own JSON output mode. */
function cliHarnesses() {
  return HARNESSES.filter((entry) => entry.runtime === "cli")
}

/**
 * Ordered binary candidates. `bundledDir` is Desktop's own native/bin (the
 * caller's `__dirname`-relative path) and `resourcesPath` the packaged app's
 * resources, used for the bundled Grok sidecar.
 */
function binaryCandidates(
  id,
  {
    platform = process.platform,
    env = process.env,
    home = os.homedir(),
    bundledDir,
    resourcesPath,
  } = {}
) {
  const entry = resolveHarness(id)
  if (!entry) throw new Error("Unsupported coding provider.")
  const win = platform === "win32"
  const pathDirs = String(env.PATH || env.Path || "")
    .split(win ? ";" : path.delimiter)
    .filter(Boolean)
  const grokName = win ? "grok.exe" : "grok"
  const bundledGrok = [
    resourcesPath ? path.join(resourcesPath, "channel-sidecars", grokName) : "",
    bundledDir ? path.join(bundledDir, grokName) : "",
  ].filter(Boolean)
  if (win) {
    const extraDirs = [
      env.APPDATA ? path.join(env.APPDATA, "npm") : "",
      env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Programs") : "",
      path.join(home, ".local", "bin"),
      path.join(home, ".bun", "bin"),
    ].filter(Boolean)
    const named = (binName) =>
      [...new Set([...extraDirs, ...pathDirs])].flatMap((dir) =>
        [".exe", ".cmd", ".bat"].map((ext) => path.join(dir, `${binName}${ext}`))
      )
    return entry.id === "grok" ? [...bundledGrok, ...named("grok")] : named(entry.binary)
  }
  const standard = (binName) => [
    path.join(home, ".local", "bin", binName),
    `/opt/homebrew/bin/${binName}`,
    `/usr/local/bin/${binName}`,
  ]
  const onPath = (binName) => pathDirs.map((dir) => path.join(dir, binName))
  switch (entry.id) {
    case "codex":
      return [
        ...standard("codex"),
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        ...onPath("codex"),
      ]
    case "grok":
      return [...bundledGrok, ...standard("grok"), ...onPath("grok")]
    case "opencode":
      // The official installer writes ~/.opencode/bin/opencode.
      return [
        path.join(home, ".opencode", "bin", "opencode"),
        ...standard("opencode"),
        ...onPath("opencode"),
      ]
    default:
      return [...standard(entry.binary), ...onPath(entry.binary)]
  }
}

function findBinary(id, { exists = fs.existsSync, ...context } = {}) {
  return binaryCandidates(id, context).find((candidate) => exists(candidate)) || null
}

/**
 * Local availability for every registered harness. Binary paths are local
 * detail: relay-facing views must drop them (see coding-jobs.cjs).
 */
function detectHarnesses(context = {}) {
  const hostLabel = (context.platform ?? process.platform) === "darwin" ? "Mac" : "computer"
  return HARNESSES.map((entry) => {
    const binaryPath = findBinary(entry.id, context)
    const ported = entry.runtime !== null
    return {
      id: entry.id,
      name: entry.name,
      aliases: [...entry.aliases],
      installed: Boolean(binaryPath),
      binaryPath,
      runtime: entry.runtime,
      status: ported ? "ported" : "stubbed",
      dispatchable: entry.dispatch && Boolean(binaryPath),
      cliproxy: Boolean(entry.cliproxy),
      subscription: entry.subscription,
      detail: !binaryPath
        ? `${entry.name} CLI is not installed on this ${hostLabel}.`
        : !ported
          ? `${entry.name} is installed, but Ditto Desktop cannot run it yet.`
          : !entry.dispatch
            ? `${entry.name} runs in Ditto Code; dispatched jobs are not enabled for it yet.`
            : `Installed on this ${hostLabel}`,
    }
  })
}

module.exports = {
  CODEX_LAUNCH_ARGS_ENV,
  HARNESSES,
  apiRootOf,
  binaryCandidates,
  claudeCliProxyEnv,
  claudeSubscriptionEnv,
  cliHarnesses,
  codexCliProxyArgs,
  codexCliProxyEnv,
  codexSubscriptionEnv,
  cursorSubscriptionEnv,
  detectHarnesses,
  findBinary,
  grokCliProxyEnv,
  grokSubscriptionEnv,
  opencodeCliProxyConfig,
  opencodeCliProxyEnv,
  opencodeSubscriptionEnv,
  piCliProxyEnv,
  piSubscriptionEnv,
  resolveHarness,
  t3ProviderHarnesses,
}
