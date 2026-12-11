"use strict"

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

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
 *   that code-providers.cjs spawns. Codex, Claude, Cursor and Grok are ported.
 * - null: registered so capabilities can report it, but no Desktop runtime
 *   drives it yet (OpenCode, Pi CLI). See docs/desktop-coding-engine.md.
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
  return { set, unset: [...CLAUDE_CLIPROXY_UNSET] }
}

/**
 * Port of heyditto-cli's native (`--mcp-only`) Claude environment: the CLI's
 * own login answers, and an inherited Router or gateway (for example from a
 * `heyditto claude` shell) can never turn a subscription job into a
 * Ditto-billed one.
 */
function claudeSubscriptionEnv({ model } = {}) {
  return {
    set: model ? { ANTHROPIC_MODEL: model } : {},
    unset: [
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_CUSTOM_HEADERS",
      "ANTHROPIC_API_KEY",
      ...(model ? [] : ["ANTHROPIC_MODEL"]),
    ],
  }
}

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
      dispatch: false,
      subscription: "ChatGPT subscription (sign in with `codex login`)",
      cliproxy: null,
      subscriptionEnv: null,
    },
    {
      id: "cursor",
      name: "Cursor Agent",
      aliases: [],
      binary: "cursor-agent",
      runtime: "t3-provider",
      dispatch: false,
      subscription: "Cursor subscription (sign in with `cursor-agent login`)",
      cliproxy: null,
      subscriptionEnv: null,
    },
    {
      id: "grok",
      name: "Grok",
      aliases: [],
      binary: "grok",
      runtime: "t3-provider",
      dispatch: false,
      subscription: "xAI account (sign in with the Grok CLI)",
      cliproxy: null,
      subscriptionEnv: null,
    },
    {
      id: "opencode",
      name: "OpenCode",
      aliases: [],
      binary: "opencode",
      runtime: null,
      dispatch: false,
      subscription: "OpenCode's configured providers (`opencode auth login`)",
      cliproxy: null,
      subscriptionEnv: null,
    },
    {
      id: "pi",
      name: "Pi",
      aliases: [],
      binary: "pi",
      runtime: null,
      dispatch: false,
      subscription: "Pi's configured providers (`pi /login`)",
      cliproxy: null,
      subscriptionEnv: null,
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
  HARNESSES,
  apiRootOf,
  binaryCandidates,
  claudeCliProxyEnv,
  claudeSubscriptionEnv,
  detectHarnesses,
  findBinary,
  resolveHarness,
  t3ProviderHarnesses,
}
