"use strict"

const { spawn } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { applyEnvPlan, plansCliProxy, redactPlanSecrets } = require("./harness-env.cjs")
const {
  CLIPROXY_PROVIDER_ID,
  cliProxyLaunch,
  preparePiAgentDir,
  removeLaunchDir,
} = require("./harness-launch.cjs")
const { findBinary } = require("./harness-registry.cjs")

/**
 * The "cli" runtime: runs a coding CLI unattended in its own JSON output mode
 * for one dispatched job. OpenCode (`opencode run --format json`) and Pi
 * (`pi --mode json`) are driven this way.
 *
 * - The prompt goes on stdin, never argv: it cannot be read as a flag or an
 *   `@file` include and does not show in the process list.
 * - The env plan from the harness registry is applied to Desktop's
 *   environment; a CLIProxy launch dir (Pi) lives under the job's stateDir and
 *   is removed when the run ends.
 * - The CLI runs in its own process group. Cancel sends SIGTERM to the group,
 *   then SIGKILL after a grace period (`taskkill /T`, then `/T /F`, on
 *   Windows), so tool subprocesses stop too.
 * - Buffered output is capped: final text at MAX_TEXT_CHARS, one JSON event
 *   line at MAX_LINE_CHARS (longer lines, such as Pi's whole-conversation
 *   `agent_end`, are skipped), diagnostics at the last 5,000 characters.
 *
 * Unattended flags:
 * - OpenCode: `run --standalone` (a private server, so this run's env and
 *   cancel apply to it instead of a shared background service), `--archived`
 *   (kept out of the person's session list). No `--auto`: OpenCode's default
 *   permissions already allow edits and shell commands, and `run` rejects
 *   every remaining "ask" itself instead of waiting, which keeps the person's
 *   own ask and deny rules in force, like the declined approvals of the other
 *   runtimes.
 * - Pi: `--mode json -p` (one prompt, then exit), `--no-session` (nothing
 *   saved to the person's session list), `--no-approve` (a project's own
 *   `.pi` extensions and settings are not trusted or run unattended), and
 *   `--exclude-tools ask_question` (an extension's question tool cannot wait
 *   for a person). Pi has no per-call approval prompts, so edits and shell
 *   commands run.
 */

const MAX_TEXT_CHARS = 200_000
const MAX_LINE_CHARS = 1_000_000
const MAX_DIAGNOSTIC_CHARS = 5_000
const CANCEL_GRACE_MS = 2_000
const SAFE_MODEL = /^[A-Za-z0-9._:/@-]{1,128}$/

function checkedModel(model) {
  if (model === undefined || model === null || model === "") return null
  if (typeof model !== "string" || !SAFE_MODEL.test(model))
    throw new Error("Model must be a plain model id.")
  return model
}

function toolDetail(input) {
  if (!input || typeof input !== "object") return undefined
  const value = input.command ?? input.filePath ?? input.path ?? input.pattern ?? input.url
  return typeof value === "string" ? value.slice(0, 200) : undefined
}

/**
 * Reads `opencode run --format json` events. Text arrives as whole parts
 * (`type: "text"`), tool calls once they finish (`type: "tool_use"`), and a
 * provider failure as `type: "error"`.
 */
function opencodeReader() {
  const parts = new Map()
  let failure = null
  return {
    get failure() {
      return failure
    },
    read(event, out) {
      if (event.type === "text" && typeof event.part?.text === "string") {
        const id = event.part.id ?? `part-${parts.size}`
        const previous = parts.get(id)
        const text = event.part.text
        if (previous === undefined) {
          out.text(`${out.length() > 0 ? "\n\n" : ""}${text}`)
        } else if (text.startsWith(previous)) {
          out.text(text.slice(previous.length))
        }
        parts.set(id, text)
      } else if (event.type === "tool_use" && event.part) {
        const state = event.part.state ?? {}
        out.tool({
          name: event.part.tool || "tool",
          status: state.status === "error" ? "failed" : state.status || "completed",
          detail: toolDetail(state.input),
        })
      } else if (event.type === "error") {
        failure = event.error?.message || event.error?.type || "OpenCode reported an error."
      }
    },
  }
}

/**
 * Reads `pi --mode json` events: `message_update` text deltas, tool
 * executions, and the final assistant message, whose `stopReason: "error"`
 * is a failure even though Pi exits 0.
 */
function piReader() {
  let failure = null
  let lastStop = null
  return {
    get failure() {
      if (failure) return failure
      return lastStop?.reason === "error"
        ? lastStop.message || "Pi's model request failed."
        : null
    },
    read(event, out) {
      const update = event.assistantMessageEvent
      if (event.type === "message_update" && update?.type === "text_delta") {
        if (typeof update.delta === "string") out.text(update.delta)
      } else if (event.type === "message_start" && event.message?.role === "assistant") {
        // A text block after an earlier one (across turns) reads as a paragraph.
        out.paragraph()
      } else if (event.type === "tool_execution_start") {
        out.tool({
          name: event.toolName || "tool",
          status: "inProgress",
          detail: toolDetail(event.args),
        })
      } else if (event.type === "message_end" && event.message?.role === "assistant") {
        lastStop = {
          reason: event.message.stopReason,
          message: event.message.errorMessage,
        }
      } else if (event.type === "auto_retry_end" && event.success === false) {
        failure = event.finalError || "Pi's model request failed."
      }
    },
  }
}

/** argv and launch files for one run. Throws before anything is spawned. */
function prepareRun(entry, input) {
  const cliproxy = input.inference?.route === "cliproxy" || plansCliProxy(input.env)
  const model = checkedModel(input.inference?.model)
  switch (entry.id) {
    case "opencode": {
      const args = ["run", "--standalone", "--format", "json", "--archived"]
      if (cliproxy) {
        const launch = cliProxyLaunch(input.inference, entry.name)
        args.push("--model", `${CLIPROXY_PROVIDER_ID}/${launch.model}`)
      } else if (model) args.push("--model", model)
      return { args, env: {}, launchDir: null, reader: opencodeReader() }
    }
    case "pi": {
      const args = [
        "--mode",
        "json",
        "-p",
        "--no-session",
        "--no-approve",
        "--exclude-tools",
        "ask_question",
      ]
      if (cliproxy) {
        const launch = preparePiAgentDir(input)
        args.push("--provider", CLIPROXY_PROVIDER_ID, "--model", launch.model)
        return { args, env: launch.env, launchDir: launch.dir, reader: piReader() }
      }
      if (model) args.push("--model", model)
      return { args, env: {}, launchDir: null, reader: piReader() }
    }
    default:
      throw new Error(`${entry.name} has no command-line runtime.`)
  }
}

/** Login shells add these; a Desktop started from Finder has a minimal PATH. */
function searchPath(binary, basePath, platform = process.platform) {
  const home = os.homedir()
  const extra =
    platform === "win32"
      ? [
          process.env.APPDATA ? path.join(process.env.APPDATA, "npm") : "",
          path.join(home, ".local", "bin"),
          path.join(home, ".bun", "bin"),
        ]
      : [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"]
  let binaryDir = path.dirname(binary)
  try {
    binaryDir = path.dirname(fs.realpathSync(binary))
  } catch {
    // A missing target surfaces as a spawn error.
  }
  return [...new Set([path.dirname(binary), binaryDir, ...extra.filter(Boolean)])]
    .concat(basePath ? [basePath] : [])
    .join(path.delimiter)
}

/** Windows npm shims (.cmd/.bat) only run through cmd.exe. */
function spawnCommand(binary, args, platform) {
  if (platform === "win32" && /\.(cmd|bat)$/i.test(binary))
    return {
      command: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", `"${[`"${binary}"`, ...args].join(" ")}"`],
      windowsVerbatimArguments: true,
    }
  return { command: binary, args, windowsVerbatimArguments: false }
}

/**
 * Runs one dispatched job through a command-line harness.
 *
 * `input` is the dispatcher's harness input: { prompt, workspace, stateDir,
 * sessionId, env (the inference plan), inference: { route, model, baseUrl },
 * onText, onEvent, onTool, approve }. Returns { child, result, cancel }:
 * `result` resolves to { text, cancelled } or rejects with an Error.
 *
 * `options` is for tests: { binaryPath, exists, env (base environment),
 * platform, graceMs, maxTextChars }.
 */
function startCliHarness(entry, input, options = {}) {
  const platform = options.platform ?? process.platform
  const baseEnv = options.env ?? process.env
  const binary =
    options.binaryPath ??
    findBinary(entry.id, {
      platform,
      env: baseEnv,
      resourcesPath: process.resourcesPath,
      ...(options.exists ? { exists: options.exists } : {}),
    })
  const hostLabel = platform === "darwin" ? "Mac" : "computer"
  if (!binary) throw new Error(`${entry.name} CLI is not installed on this ${hostLabel}.`)
  if (typeof input?.prompt !== "string" || !input.prompt.trim())
    throw new Error("Send a coding task.")
  const run = prepareRun(entry, input)
  const graceMs = options.graceMs ?? CANCEL_GRACE_MS
  const maxText = options.maxTextChars ?? MAX_TEXT_CHARS
  const redact = (text) => redactPlanSecrets(text, input.env)

  let child
  try {
    const env = {
      ...applyEnvPlan(baseEnv, input.env),
      ...run.env,
      PATH: searchPath(binary, baseEnv.PATH || baseEnv.Path || "", platform),
    }
    if (platform === "win32") delete env.Path
    const command = spawnCommand(binary, run.args, platform)
    child = spawn(command.command, command.args, {
      cwd: input.workspace,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: platform !== "win32",
      windowsHide: true,
      windowsVerbatimArguments: command.windowsVerbatimArguments,
    })
  } catch (error) {
    removeLaunchDir(run.launchDir)
    throw error
  }

  let text = ""
  let truncated = false
  let paragraph = false
  let diagnostic = ""
  let spawnError = null
  let cancelled = false
  let exited = false
  let killTimer = null
  let drainTimer = null

  const out = {
    length: () => text.length,
    paragraph: () => {
      paragraph = text.length > 0
    },
    text: (delta) => {
      if (typeof delta !== "string" || !delta) return
      const piece = `${paragraph ? "\n\n" : ""}${delta}`
      paragraph = false
      const room = Math.max(0, maxText - text.length)
      const kept = piece.slice(0, room)
      if (kept.length < piece.length) truncated = true
      if (!kept) return
      text += kept
      safely(() => input.onText?.(kept))
    },
    tool: (tool) => safely(() => input.onTool?.(tool)),
  }

  let pending = ""
  let skipping = false
  const handleLine = (line) => {
    const trimmed = line.replace(/\r$/, "").trim()
    if (!trimmed.startsWith("{")) return
    let event
    try {
      event = JSON.parse(trimmed)
    } catch {
      return
    }
    if (!event || typeof event !== "object") return
    safely(() => input.onEvent?.(event))
    run.reader.read(event, out)
  }
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk) => {
    let rest = chunk
    for (;;) {
      const newline = rest.indexOf("\n")
      if (newline === -1) {
        if (!skipping) pending += rest
        if (pending.length > MAX_LINE_CHARS) {
          pending = ""
          skipping = true
        }
        return
      }
      const line = pending + rest.slice(0, newline)
      rest = rest.slice(newline + 1)
      pending = ""
      if (skipping) skipping = false
      else if (line.length <= MAX_LINE_CHARS) handleLine(line)
    }
  })
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(-MAX_DIAGNOSTIC_CHARS)
  })
  child.stdin.on("error", () => {
    // The CLI may exit before reading its prompt; its exit explains why.
  })
  child.stdin.end(input.prompt)

  const signalGroup = (signal) => {
    if (!Number.isInteger(child.pid) || child.pid <= 0) return
    if (platform === "win32") {
      const args = ["/pid", String(child.pid), "/T", ...(signal === "SIGKILL" ? ["/F"] : [])]
      try {
        spawn("taskkill", args, { stdio: "ignore", windowsHide: true }).on("error", () => {})
      } catch {
        // taskkill is part of Windows; nothing else can stop the tree.
      }
      return
    }
    try {
      process.kill(-child.pid, signal)
    } catch (error) {
      if (error.code !== "ESRCH") throw error
    }
  }

  const cancel = () => {
    if (cancelled || exited) return false
    cancelled = true
    signalGroup("SIGTERM")
    killTimer = setTimeout(() => signalGroup("SIGKILL"), graceMs)
    killTimer.unref?.()
    return true
  }

  child.once("exit", () => {
    exited = true
    clearTimeout(killTimer)
    // Tool subprocesses left in the group must not outlive a cancelled run.
    if (cancelled) signalGroup("SIGKILL")
    // A grandchild that escaped the group but holds the pipes open must not
    // keep the job running: stop reading after a grace period.
    drainTimer = setTimeout(() => {
      child.stdout.destroy()
      child.stderr.destroy()
    }, graceMs)
    drainTimer.unref?.()
  })

  const result = new Promise((resolve, reject) => {
    child.once("error", (error) => {
      spawnError = error
    })
    child.once("close", (code, signal) => {
      clearTimeout(killTimer)
      clearTimeout(drainTimer)
      removeLaunchDir(run.launchDir)
      if (pending && !skipping && pending.length <= MAX_LINE_CHARS) handleLine(pending)
      pending = ""
      const finalText = text.trim()
      if (cancelled) return resolve({ text: finalText, cancelled: true, truncated })
      const failure = spawnError
        ? `${entry.name} could not start: ${spawnError.message}`
        : run.reader.failure ||
          (code === 0
            ? null
            : diagnostic.trim() ||
              `${entry.name} exited ${signal ? `on ${signal}` : `with code ${code}`} before completing the task.`)
      if (failure) reject(new Error(redact(failure).slice(0, 2000)))
      else resolve({ text: finalText, cancelled: false, truncated })
    })
  })

  return { child, result, cancel }
}

function safely(callback) {
  try {
    callback()
  } catch {
    // A presentation callback must never break the run.
  }
}

module.exports = { MAX_LINE_CHARS, MAX_TEXT_CHARS, startCliHarness }
