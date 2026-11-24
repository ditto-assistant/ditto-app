const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawn } = require("node:child_process")
const { StringDecoder } = require("node:string_decoder")

const MAX_MESSAGE_CHARS = 32_000
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 15_000
const STATUS_TIMEOUT_MS = 5_000
const KILL_GRACE_MS = 2_000
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/
const SAFE_REF = /^[A-Za-z0-9._/@-]{1,128}$/

function isRegularFile(candidate, existsImpl = fs.existsSync, statImpl = fs.statSync) {
  if (!candidate || typeof candidate !== "string") return false
  try {
    return existsImpl(candidate) && statImpl(candidate).isFile()
  } catch {
    return false
  }
}

function t3BinaryCandidates(platform = process.platform) {
  // Only return directly spawnable executables (`shell: false`): on Windows,
  // Node cannot directly spawn `.cmd`/`.bat` shims without a shell, so we
  // restrict discovery to `t3.exe` so detection and direct execution agree.
  return platform === "win32" ? ["t3.exe"] : ["t3"]
}

/**
 * Finds the installed `t3` CLI binary across PATH and standard user/Homebrew
 * locations without invoking a shell.
 */
function findT3Binary({
  env = process.env,
  exists = fs.existsSync,
  stat = fs.statSync,
  home = os.homedir(),
  platform = process.platform,
  extraDirs = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ],
} = {}) {
  const names = t3BinaryCandidates(platform)
  const delimiter = platform === "win32" ? ";" : ":"
  const pathDirs = String(env.PATH || "")
    .split(delimiter)
    .filter(Boolean)
  const seen = new Set()
  for (const dir of [...pathDirs, ...(Array.isArray(extraDirs) ? extraDirs : [])]) {
    if (!dir || seen.has(dir)) continue
    seen.add(dir)
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (isRegularFile(candidate, exists, stat)) {
        return candidate
      }
    }
  }
  return null
}

function validatePathOrProject(value, label) {
  if (typeof value !== "string") throw new Error(`Invalid ${label}.`)
  const trimmed = value.trim()
  if (
    !trimmed ||
    trimmed.length > 512 ||
    trimmed.includes("\0") ||
    trimmed.startsWith("-")
  ) {
    throw new Error(`Invalid ${label}.`)
  }
  return trimmed
}

function validateThreadId(threadId) {
  if (
    typeof threadId !== "string" ||
    !SAFE_ID.test(threadId) ||
    threadId.startsWith("-")
  ) {
    throw new Error("Invalid T3 thread id.")
  }
  return threadId
}

function validateMessage(message) {
  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.length > MAX_MESSAGE_CHARS ||
    message.includes("\0")
  ) {
    throw new Error("Enter a T3 task message under 32,000 characters.")
  }
  return message
}

function redactErrorText(text) {
  return String(text || "")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|ditto_[a-z]+_[A-Za-z0-9_-]{12,})\b/g, "[redacted]")
    .trim()
    .slice(0, 600)
}

/**
 * Runs the `t3` CLI via direct process spawn (no shell), optionally streaming
 * `stdinText` on stdin and capping stdout/stderr bytes and wall time.
 */
function runT3Command({
  binary,
  args,
  stdinText = null,
  cwd,
  env = process.env,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  spawnImpl = spawn,
}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(binary, args, {
      cwd,
      env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    })

    const stdoutDecoder = new StringDecoder("utf8")
    const stderrDecoder = new StringDecoder("utf8")
    let stdout = ""
    let stderr = ""
    let stdoutBytes = 0
    let stderrBytes = 0
    let settled = false
    let killTimer = null

    const escalateTerminate = () => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM")
        }
      } catch {
        // Ignore kill failures on already exited processes.
      }
      if (!killTimer) {
        killTimer = setTimeout(() => {
          killTimer = null
          try {
            if (child.exitCode === null && child.signalCode === null) {
              child.kill("SIGKILL")
            }
          } catch {
            // Ignore kill failures on already exited processes.
          }
        }, KILL_GRACE_MS)
        killTimer.unref?.()
      }
    }

    const finish = (err, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(value)
    }

    const timer = setTimeout(() => {
      escalateTerminate()
      finish(new Error("T3 CLI timed out."))
    }, timeoutMs)

    child.stdout?.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      stdoutBytes += buf.length
      if (stdoutBytes > MAX_OUTPUT_BYTES) {
        escalateTerminate()
        finish(new Error("T3 CLI output exceeded the size limit."))
        return
      }
      stdout += stdoutDecoder.write(buf)
    })

    child.stderr?.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const remaining = 64 * 1024 - stderrBytes
      if (remaining > 0) {
        stderr += stderrDecoder.write(buf.subarray(0, remaining))
        stderrBytes += Math.min(buf.length, remaining)
      }
    })

    child.once("error", (err) => {
      if (killTimer) {
        clearTimeout(killTimer)
        killTimer = null
      }
      finish(new Error(`Could not run T3 CLI: ${redactErrorText(err.message)}`))
    })

    child.once("close", (code) => {
      if (killTimer) {
        clearTimeout(killTimer)
        killTimer = null
      }
      stdout += stdoutDecoder.end()
      stderr += stderrDecoder.end()
      if (code !== 0) {
        const detail = redactErrorText(stderr || stdout)
        finish(
          new Error(
            detail
              ? `T3 CLI exited with code ${code}: ${detail}`
              : `T3 CLI exited with code ${code}.`
          )
        )
        return
      }
      finish(null, { stdout, stderr })
    })

    if (child.stdin) {
      child.stdin.on("error", () => {
        // Ignore EPIPE when child exits before consuming stdin.
      })
      if (typeof stdinText === "string") {
        child.stdin.end(stdinText, "utf8")
      } else {
        child.stdin.end()
      }
    }
  })
}

function parseJsonOutput(stdout, fallbackLabel) {
  const trimmed = String(stdout || "").trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    throw new Error(`T3 CLI returned invalid JSON for ${fallbackLabel}.`)
  }
}

class T3CliClient {
  constructor({
    env = process.env,
    exists = fs.existsSync,
    stat = fs.statSync,
    spawnImpl = spawn,
    home = os.homedir(),
    platform = process.platform,
    extraDirs,
  } = {}) {
    this.env = env
    this.exists = exists
    this.stat = stat
    this.spawnImpl = spawnImpl
    this.home = home
    this.platform = platform
    this.extraDirs = extraDirs
  }

  resolveBinary() {
    return findT3Binary({
      env: this.env,
      exists: this.exists,
      stat: this.stat,
      home: this.home,
      platform: this.platform,
      ...(this.extraDirs !== undefined ? { extraDirs: this.extraDirs } : {}),
    })
  }

  requireBinary() {
    const binary = this.resolveBinary()
    if (!binary) {
      throw new Error("T3 CLI is not installed on this computer.")
    }
    return binary
  }

  async status({ baseDir } = {}) {
    const binary = this.resolveBinary()
    if (!binary) {
      return { available: false, binaryPath: null, status: null }
    }
    const args = ["status", "--json"]
    if (baseDir) {
      args.push("--base-dir", validatePathOrProject(baseDir, "T3 base directory"))
    }
    try {
      const { stdout } = await runT3Command({
        binary,
        args,
        env: this.env,
        timeoutMs: STATUS_TIMEOUT_MS,
        spawnImpl: this.spawnImpl,
      })
      return {
        available: true,
        binaryPath: binary,
        status: parseJsonOutput(stdout, "status"),
      }
    } catch (err) {
      return {
        available: true,
        binaryPath: binary,
        status: null,
        error: redactErrorText(err instanceof Error ? err.message : String(err)),
      }
    }
  }

  async listThreads({ project, baseDir } = {}) {
    const binary = this.requireBinary()
    const args = ["thread", "list", "--json"]
    if (project) {
      args.push("--project", validatePathOrProject(project, "T3 project"))
    }
    if (baseDir) {
      args.push("--base-dir", validatePathOrProject(baseDir, "T3 base directory"))
    }
    const { stdout } = await runT3Command({
      binary,
      args,
      cwd: project && fs.existsSync(project) ? project : undefined,
      env: this.env,
      spawnImpl: this.spawnImpl,
    })
    const parsed = parseJsonOutput(stdout, "thread list")
    if (Array.isArray(parsed)) return { threads: parsed }
    if (parsed && Array.isArray(parsed.threads)) return parsed
    return { threads: [], raw: parsed }
  }

  async startThread({ project, message, title, worktree, branch, baseDir } = {}) {
    const binary = this.requireBinary()
    const cleanProject = validatePathOrProject(project, "T3 project")
    const cleanMessage = validateMessage(message)
    const args = ["thread", "start", "--json"]
    if (baseDir) {
      args.push("--base-dir", validatePathOrProject(baseDir, "T3 base directory"))
    }
    if (typeof title === "string" && title.trim()) {
      const cleanTitle = title.trim().slice(0, 140)
      if (cleanTitle.includes("\0") || cleanTitle.startsWith("-")) {
        throw new Error("Invalid thread title.")
      }
      args.push("--title", cleanTitle)
    }
    if (typeof worktree === "string" && worktree.trim()) {
      const cleanRef = worktree.trim()
      if (
        !SAFE_REF.test(cleanRef) ||
        cleanRef.startsWith("-") ||
        cleanRef.includes("..")
      ) {
        throw new Error("Invalid worktree base ref.")
      }
      args.push("--worktree", cleanRef)
    }
    if (typeof branch === "string" && branch.trim()) {
      const cleanBranch = branch.trim()
      if (
        !SAFE_REF.test(cleanBranch) ||
        cleanBranch.startsWith("-") ||
        cleanBranch.includes("..")
      ) {
        throw new Error("Invalid worktree branch name.")
      }
      args.push("--branch", cleanBranch)
    }
    // Pass "-" so message is delivered over stdin, avoiding argv limits and flag parsing.
    args.push("--", cleanProject, "-")
    const { stdout } = await runT3Command({
      binary,
      args,
      stdinText: cleanMessage,
      cwd: fs.existsSync(cleanProject) ? cleanProject : undefined,
      env: this.env,
      spawnImpl: this.spawnImpl,
    })
    return parseJsonOutput(stdout, "thread start")
  }

  async assertWorkspaceOwnsThread({ project, threadId, baseDir }) {
    const cleanProject = validatePathOrProject(project, "T3 project")
    const listed = await this.listThreads({ project: cleanProject, baseDir })
    const threads = Array.isArray(listed?.threads) ? listed.threads : []
    const owned = threads.some(
      (entry) => entry && typeof entry === "object" && entry.id === threadId
    )
    if (!owned) {
      throw new Error("T3 thread does not belong to the active workspace.")
    }
  }

  async sendThread({ project, threadId, message, baseDir } = {}) {
    const binary = this.requireBinary()
    const cleanId = validateThreadId(threadId)
    const cleanMessage = validateMessage(message)
    if (project) {
      await this.assertWorkspaceOwnsThread({
        project,
        threadId: cleanId,
        baseDir,
      })
    }
    const args = ["thread", "send", "--json"]
    if (baseDir) {
      args.push("--base-dir", validatePathOrProject(baseDir, "T3 base directory"))
    }
    args.push("--", cleanId, "-")
    const { stdout } = await runT3Command({
      binary,
      args,
      stdinText: cleanMessage,
      cwd: project && fs.existsSync(project) ? project : undefined,
      env: this.env,
      spawnImpl: this.spawnImpl,
    })
    return parseJsonOutput(stdout, "thread send")
  }

  async showThread({ project, threadId, messages, baseDir } = {}) {
    const binary = this.requireBinary()
    const cleanId = validateThreadId(threadId)
    if (project) {
      await this.assertWorkspaceOwnsThread({
        project,
        threadId: cleanId,
        baseDir,
      })
    }
    const args = ["thread", "show", "--json"]
    if (baseDir) {
      args.push("--base-dir", validatePathOrProject(baseDir, "T3 base directory"))
    }
    if (messages !== undefined) {
      const count = Number(messages)
      if (!Number.isInteger(count) || count < 1 || count > 100) {
        throw new Error("Invalid T3 message count.")
      }
      args.push("--messages", String(count))
    }
    args.push("--", cleanId)
    const { stdout } = await runT3Command({
      binary,
      args,
      cwd: project && fs.existsSync(project) ? project : undefined,
      env: this.env,
      spawnImpl: this.spawnImpl,
    })
    return parseJsonOutput(stdout, "thread show")
  }
}

module.exports = {
  T3CliClient,
  findT3Binary,
  t3BinaryCandidates,
}
