"use strict"

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { CLIPROXY_KEY_ENV } = require("./harness-env.cjs")

/**
 * Launch-scoped config directories for CLIProxy routes that a harness only
 * accepts on disk (a GROK_HOME, a Pi agent dir). Each lives under the
 * dispatcher's stateDir, is 0700 with 0600 files, holds no secret (the proxy
 * key rides CLIPROXY_API_KEY) and is removed when the run ends. Nothing is
 * ever written to the person's own ~/.grok or ~/.pi.
 */

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/
const SAFE_VALUE = /^[A-Za-z0-9._:/@[\]-]{1,256}$/
const LAUNCH_ROOT = "coding-job-launch"

/** Provider id the launch configs address CLIProxy by. */
const CLIPROXY_PROVIDER_ID = "cliproxy"

function checkedValue(value, label) {
  if (typeof value !== "string" || !SAFE_VALUE.test(value))
    throw new Error(`CLIProxy ${label} is not a plain value.`)
  return value
}

/**
 * The CLIProxy details a launch config needs, from the dispatcher's
 * `inference` ({ route, model, baseUrl }). Fails closed: a CLIProxy plan
 * without them must never fall back to the person's own home, whose saved
 * login would then be sent to the proxy.
 */
function cliProxyLaunch(inference, name) {
  if (!inference?.baseUrl || !inference?.model)
    throw new Error(`${name} needs the CLIProxy URL and model to run on CLIProxy.`)
  return {
    baseUrl: checkedValue(inference.baseUrl, "URL"),
    model: checkedValue(inference.model, "model"),
  }
}

function createLaunchDir(stateDir, sessionId, label) {
  const root = path.join(stateDir || path.join(os.tmpdir(), "ditto-provider-runtime"), LAUNCH_ROOT)
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const id = SAFE_ID.test(String(sessionId ?? "")) ? sessionId : randomUUID()
  const dir = fs.mkdtempSync(path.join(root, `${label}-${id}-`))
  fs.chmodSync(dir, 0o700)
  return dir
}

function writePrivateFile(file, content) {
  fs.writeFileSync(file, content, { mode: 0o600 })
  fs.chmodSync(file, 0o600)
}

function removeLaunchDir(dir) {
  if (!dir) return
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // A later run can clean a directory a crashed run left behind.
  }
}

/**
 * GROK_HOME config.toml routing Grok at CLIProxy, the shape of ditto-cli
 * grokModelConfig: one custom model whose key comes from CLIPROXY_API_KEY.
 * Grok sends its main turns to `<base_url>/chat/completions`.
 */
function grokHomeConfig({ baseUrl, model }) {
  return `${[
    `[model.${CLIPROXY_PROVIDER_ID}]`,
    `model = ${JSON.stringify(model)}`,
    `base_url = ${JSON.stringify(baseUrl)}`,
    `name = ${JSON.stringify("CLIProxy")}`,
    `env_key = ${JSON.stringify(CLIPROXY_KEY_ENV)}`,
    "context_window = 200000",
    "",
    "[models]",
    `default = ${JSON.stringify(CLIPROXY_PROVIDER_ID)}`,
  ].join("\n")}\n`
}

/**
 * Pi models.json adding CLIProxy as an OpenAI-compatible provider. Pi expands
 * `$NAME` in apiKey at request time, so the key stays in the environment.
 */
function piModelsConfig({ baseUrl, model }) {
  return `${JSON.stringify(
    {
      providers: {
        [CLIPROXY_PROVIDER_ID]: {
          name: "CLIProxy",
          baseUrl,
          api: "openai-completions",
          apiKey: `$${CLIPROXY_KEY_ENV}`,
          models: [{ id: model }],
        },
      },
    },
    null,
    2
  )}\n`
}

/** Prepares a launch GROK_HOME; returns { dir, env } for the run. */
function prepareGrokHome({ stateDir, sessionId, inference }) {
  const launch = cliProxyLaunch(inference, "Grok")
  const dir = createLaunchDir(stateDir, sessionId, "grok")
  try {
    writePrivateFile(path.join(dir, "config.toml"), grokHomeConfig(launch))
  } catch (error) {
    removeLaunchDir(dir)
    throw error
  }
  return { dir, env: { GROK_HOME: dir } }
}

/** Prepares a launch Pi agent dir; returns { dir, env, model }. */
function preparePiAgentDir({ stateDir, sessionId, inference }) {
  const launch = cliProxyLaunch(inference, "Pi")
  const dir = createLaunchDir(stateDir, sessionId, "pi")
  try {
    writePrivateFile(path.join(dir, "models.json"), piModelsConfig(launch))
  } catch (error) {
    removeLaunchDir(dir)
    throw error
  }
  return { dir, env: { PI_CODING_AGENT_DIR: dir }, model: launch.model }
}

module.exports = {
  CLIPROXY_PROVIDER_ID,
  cliProxyLaunch,
  createLaunchDir,
  grokHomeConfig,
  piModelsConfig,
  prepareGrokHome,
  preparePiAgentDir,
  removeLaunchDir,
}
