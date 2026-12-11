"use strict"

const os = require("node:os")
const path = require("node:path")

/**
 * Environment isolation for dispatched coding jobs.
 *
 * A Desktop started from a `heyditto <harness>` shell, Ditto Remote or a Ditto
 * Code terminal inherits that launch's Ditto Router wiring: endpoint keys,
 * gateway base URLs, session headers and launch-scoped homes (ditto-cli
 * src/agents/{claude,codex,grok,cursor,opencode}.ts). A dispatched job must
 * run on the CLI's own login or on CLIProxy, never on Ditto credits, so every
 * harness's env plan drops those variables.
 *
 * The rule for a variable that could also be the person's own:
 * - a variable only a Ditto launch sets (DITTO_LAUNCH_ENV) is always removed;
 * - any other variable is removed when its value carries a Ditto signal: a
 *   heyditto.ai URL (or the exported DITTO_INFERENCE_BASE_URL), a Ditto key
 *   (`ditto_inf_…`, `ditto_mcp_…`, `ditto_agent_…`, or equal to an inherited
 *   Ditto key), `X-Ditto-*` headers, or a ditto-cli launch home;
 * - when a launch marker shows that heyditto set a whole group together (a
 *   Router launch's ANTHROPIC_CUSTOM_HEADERS, a ditto-cli GROK_HOME), the
 *   group's other variables go too, because they were set by the same launch
 *   even where their own value carries no signal (a CLIProxy loopback URL).
 * Values without a signal stay, so a person's own OPENAI_API_KEY, XAI_API_KEY,
 * GROK_HOME or gateway URL keeps working.
 *
 * DITTO_API_KEY is the person's own heyditto credential, not launch wiring, so
 * it is kept; its value is still a signal for other variables.
 */

// The launcher's own process plumbing; an inference plan never replaces these.
const PROTECTED_ENV = new Set(["PATH", "Path", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"])
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,127}$/

/** Env var that carries the CLIProxy key into every CLIProxy route. */
const CLIPROXY_KEY_ENV = "CLIPROXY_API_KEY"

// Variables only a Ditto launch sets, for one session (ditto-cli launch,
// Ditto Remote, the T3 launcher, Desktop's sandboxed Pi).
const DITTO_LAUNCH_ENV = Object.freeze([
  "DITTO_INFERENCE_API_KEY",
  "DITTO_ROUTER_MCP_KEY",
  "DITTO_SESSION_ID",
  "DITTO_AUTO_MODE_CLASSIFIER_APPLIED",
  "DITTO_REMOTE_SESSION_ID",
  "DITTO_REMOTE_CWD",
  "DITTO_REMOTE_ENDPOINT",
  "DITTO_T3_ENDPOINT",
  "DITTO_T3_ENDPOINT_MODE",
  "DITTO_T3_INFERENCE",
  "DITTO_T3_HEYDITTO_BIN",
  "DITTO_T3_CLAUDE_BIN",
  "DITTO_CODING_AGENT_DIR",
])

// Ditto credentials whose values mark other variables as Ditto-routed.
const DITTO_KEY_ENV = Object.freeze(["DITTO_INFERENCE_API_KEY", "DITTO_ROUTER_MCP_KEY", "DITTO_API_KEY"])
// Ditto's endpoint (ditto_inf_), MCP (ditto_mcp_) and runner (ditto_agent_) keys.
const DITTO_KEY_PREFIX = /^ditto_(?:inf|mcp|agent)_[A-Za-z0-9_-]{8,}$/
const DITTO_TEXT_SIGNAL =
  /heyditto\.ai|\{env:DITTO_[A-Z0-9_]+\}|\bDITTO_(?:INFERENCE_API_KEY|ROUTER_MCP_KEY)\b|x-ditto-|ditto_(?:inf|mcp|agent)_/i

// Groups a heyditto launch sets together (ditto-cli planClaude, planGrok).
const ANTHROPIC_ROUTER_GROUP = Object.freeze([
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_MODEL",
])
const GROK_LAUNCH_GROUP = Object.freeze([
  "GROK_HOME",
  "GROK_MODELS_BASE_URL",
  "GROK_XAI_API_BASE_URL",
  "XAI_API_KEY",
])

function isDittoHost(hostname) {
  const host = String(hostname).toLowerCase().replace(/\.$/, "")
  return host === "heyditto.ai" || host.endsWith(".heyditto.ai")
}

function parseUrl(value) {
  try {
    return new URL(String(value).trim())
  } catch {
    return null
  }
}

/** A heyditto.ai URL, or the Router base URL a Ditto app exported. */
function isDittoUrl(value, env = {}) {
  const url = parseUrl(value)
  if (!url || !["http:", "https:"].includes(url.protocol)) return false
  if (isDittoHost(url.hostname)) return true
  const router = env.DITTO_INFERENCE_BASE_URL && parseUrl(env.DITTO_INFERENCE_BASE_URL)
  return Boolean(router && router.origin === url.origin)
}

function dittoKeyValues(env = {}) {
  return new Set(
    DITTO_KEY_ENV.map((name) => env[name]?.trim()).filter((value) => value && value.length >= 8)
  )
}

/** A Ditto endpoint, MCP or agent key, or a value equal to an inherited one. */
function isDittoKey(value, env = {}, keys = dittoKeyValues(env)) {
  const text = String(value ?? "").trim()
  return Boolean(text) && (DITTO_KEY_PREFIX.test(text) || keys.has(text))
}

/** ANTHROPIC_CUSTOM_HEADERS (`Name: value` lines) naming a Ditto header. */
function hasDittoHeaders(value) {
  return /(^|[\n,])\s*x-ditto-[a-z0-9-]*\s*:/i.test(String(value ?? ""))
}

/** Config text (OPENCODE_CONFIG_CONTENT, Codex launch args) that routes through Ditto. */
function hasDittoText(value, env = {}, keys = dittoKeyValues(env)) {
  const text = String(value ?? "")
  if (DITTO_TEXT_SIGNAL.test(text)) return true
  const router = env.DITTO_INFERENCE_BASE_URL?.trim()
  if (router && text.includes(router.replace(/\/+$/, ""))) return true
  for (const key of keys) if (text.includes(key)) return true
  return false
}

function isInside(child, root) {
  const relative = path.relative(root, child)
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

/**
 * A launch-scoped GROK_HOME made by ditto-cli ensureGrokHome:
 * `<config dir>/grok-homes/<session>` under DITTO_CONFIG_DIR or
 * `$XDG_CONFIG_HOME/heyditto/cli` (default ~/.config/heyditto/cli).
 */
function isDittoGrokHome(value, env = {}, home = env.HOME || os.homedir()) {
  if (typeof value !== "string" || !value.trim()) return false
  const resolved = path.resolve(value.trim())
  const configDirs = [
    env.DITTO_CONFIG_DIR,
    path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "heyditto", "cli"),
    path.join(home, ".config", "heyditto", "cli"),
  ].filter(Boolean)
  if (configDirs.some((dir) => isInside(resolved, path.join(path.resolve(dir), "grok-homes"))))
    return true
  return /[\\/]heyditto[\\/]cli[\\/]grok-homes[\\/]/.test(`${resolved}${path.sep}`)
}

/**
 * Names every harness's plan unsets so no Ditto launch wiring reaches a job:
 * DITTO_LAUNCH_ENV always, plus inherited variables carrying a Ditto signal
 * (see the module comment). Only names a plan may touch are returned.
 */
function dittoEnvUnset(env = process.env, { home = env.HOME || os.homedir() } = {}) {
  const names = new Set(DITTO_LAUNCH_ENV)
  const keys = dittoKeyValues(env)
  const add = (name) => {
    if (ENV_NAME.test(name) && !PROTECTED_ENV.has(name)) names.add(name)
  }
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string" || name.startsWith("DITTO_")) continue
    if (isDittoKey(value, env, keys) || isDittoUrl(value, env)) add(name)
  }
  // A Router launch of Claude Code sets base URL, token, headers and model
  // together; the session header marks all four as Ditto's.
  if (hasDittoHeaders(env.ANTHROPIC_CUSTOM_HEADERS))
    for (const name of ANTHROPIC_ROUTER_GROUP) add(name)
  // planGrok points GROK_HOME at a ditto-cli home and sets the gateway URLs
  // and XAI_API_KEY with it, even when the gateway is a CLIProxy.
  if (isDittoGrokHome(env.GROK_HOME, env, home)) for (const name of GROK_LAUNCH_GROUP) add(name)
  // Config handed over whole: heyditto opencode's provider, or a Codex
  // provider in the vendored adapter's extra app-server arguments.
  for (const name of ["OPENCODE_CONFIG_CONTENT", "T3CODE_CODEX_LAUNCH_ARGS"])
    if (env[name] && hasDittoText(env[name], env, keys)) add(name)
  // Desktop's sandboxed Pi exports its private agent dir under both names.
  if (
    env.PI_CODING_AGENT_DIR &&
    env.DITTO_CODING_AGENT_DIR &&
    path.resolve(env.PI_CODING_AGENT_DIR) === path.resolve(env.DITTO_CODING_AGENT_DIR)
  )
    add("PI_CODING_AGENT_DIR")
  // planClaude marks the Auto Mode classifier id it set for CLIProxy or the
  // Router; anywhere else it names a model nobody serves.
  if (
    env.DITTO_AUTO_MODE_CLASSIFIER_APPLIED !== undefined &&
    env.CLAUDE_CODE_AUTO_MODE_MODEL === env.DITTO_AUTO_MODE_CLASSIFIER_APPLIED
  )
    add("CLAUDE_CODE_AUTO_MODE_MODEL")
  return [...names]
}

/** A `{ set, unset }` plan whose unset list never names a variable it sets. */
function envPlan(set = {}, ...unsetLists) {
  const unset = [...new Set(unsetLists.flat())].filter((name) => !Object.hasOwn(set, name))
  return { set, unset }
}

/**
 * Apply an inference plan ({ set, unset }) from the harness registry to an
 * environment. Throws on a name a plan may not touch or a value that could
 * smuggle extra lines into a config parser.
 */
function applyEnvPlan(env, plan) {
  if (!plan) return env
  const next = { ...env }
  for (const key of plan.unset ?? []) {
    if (!ENV_NAME.test(key) || PROTECTED_ENV.has(key))
      throw new Error("Invalid inference environment.")
    delete next[key]
  }
  for (const [key, value] of Object.entries(plan.set ?? {})) {
    if (
      !ENV_NAME.test(key) ||
      PROTECTED_ENV.has(key) ||
      typeof value !== "string" ||
      /[\0\r\n]/.test(value)
    )
      throw new Error("Invalid inference environment.")
    next[key] = value
  }
  return next
}

/** Removes every occurrence of the plan's secret values from a message. */
function redactPlanSecrets(text, plan) {
  let out = String(text ?? "")
  for (const [name, value] of Object.entries(plan?.set ?? {}))
    if (/KEY|TOKEN|SECRET|PASSWORD/.test(name) && typeof value === "string" && value.length >= 4)
      out = out.split(value).join("<redacted>")
  return out
}

/** True when a plan routes a harness to CLIProxy (it carries the proxy key). */
function plansCliProxy(plan) {
  return Object.hasOwn(plan?.set ?? {}, CLIPROXY_KEY_ENV)
}

module.exports = {
  CLIPROXY_KEY_ENV,
  DITTO_LAUNCH_ENV,
  ENV_NAME,
  PROTECTED_ENV,
  applyEnvPlan,
  dittoEnvUnset,
  envPlan,
  hasDittoHeaders,
  hasDittoText,
  isDittoGrokHome,
  isDittoKey,
  isDittoUrl,
  plansCliProxy,
  redactPlanSecrets,
}
