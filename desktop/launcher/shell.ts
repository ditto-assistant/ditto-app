/** Reads the shell's history and runs the commands picked in the launcher. */
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { unwatchFile, watchFile } from "node:fs"
import { appendFile, mkdir, open, writeFile } from "node:fs/promises"
import { userInfo } from "node:os"
import { posix } from "node:path"
import { isSignIn, type Ran } from "./commands"

/** Enough for years of commands, and quick to read. */
const MAX_HISTORY_BYTES = 4 * 1024 * 1024
/** A sign-in left open in the browser gives up after this. */
const RUN_MS = 15 * 60_000
const MAX_OUTPUT = 8192

const ZSH = ".zsh_history"
const BASH = ".bash_history"
const FISH = ".local/share/fish/fish_history"

export const historyFiles = (home: string) =>
  [ZSH, BASH, FISH].map((file) => posix.join(home, file))

/** zsh stores some bytes as 0x83 and the byte with one bit flipped. */
function unmetafy(bytes: Buffer): string {
  const plain = Buffer.alloc(bytes.length)
  let length = 0
  for (let i = 0; i < bytes.length; i++)
    plain[length++] =
      bytes[i] === 0x83 && i + 1 < bytes.length ? bytes[++i] ^ 32 : bytes[i]
  return plain.toString("utf8", 0, length)
}

export function parseZshHistory(bytes: Buffer): Ran[] {
  // A backslash at the end of a line continues the command on the next one.
  return unmetafy(bytes)
    .split(/(?<!\\)\n/)
    .filter(Boolean)
    .map((entry) => {
      const timed = /^: (\d+):\d+;([\s\S]*)$/.exec(entry)
      return timed
        ? { line: timed[2], at: Number(timed[1]) * 1000 }
        : { line: entry, at: null }
    })
}

export function parseBashHistory(bytes: Buffer): Ran[] {
  const ran: Ran[] = []
  let at: number | null = null
  for (const line of bytes.toString("utf8").split("\n")) {
    const stamp = /^#(\d{9,})$/.exec(line)
    if (stamp) at = Number(stamp[1]) * 1000
    else if (line) {
      ran.push({ line, at })
      at = null
    }
  }
  return ran
}

export function parseFishHistory(bytes: Buffer): Ran[] {
  const ran: Ran[] = []
  for (const line of bytes.toString("utf8").split("\n")) {
    const command = /^- cmd: (.*)$/.exec(line)
    const when = /^ {2}when: (\d+)$/.exec(line)
    if (command) ran.push({ line: command[1], at: null })
    else if (when && ran.length) ran.at(-1)!.at = Number(when[1]) * 1000
  }
  return ran
}

/** The end of a file, from the first whole line, or null without the file. */
async function readEnd(path: string): Promise<Buffer | null> {
  const file = await open(path, "r").catch(() => null)
  if (!file) return null
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - MAX_HISTORY_BYTES)
    const bytes = Buffer.alloc(size - start)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, start)
    const read = bytes.subarray(0, bytesRead)
    if (start === 0) return read
    const lineEnd = read.indexOf(10)
    return read.subarray(lineEnd < 0 ? read.length : lineEnd + 1)
  } finally {
    await file.close()
  }
}

export async function readShellHistory(home: string): Promise<Ran[]> {
  const [zsh, bash, fish] = await Promise.all(historyFiles(home).map(readEnd))
  return [
    ...(zsh ? parseZshHistory(zsh) : []),
    ...(bash ? parseBashHistory(bash) : []),
    ...(fish ? parseFishHistory(fish) : []),
  ]
}

/** Calls back after a terminal adds to its history. */
export function watchShellHistory(
  home: string,
  onChange: () => void
): () => void {
  const files = historyFiles(home)
  const changed = () => onChange()
  for (const file of files)
    watchFile(file, { interval: 5000, persistent: false }, changed)
  return () => {
    for (const file of files) unwatchFile(file, changed)
  }
}

/**
 * Adds a command to zsh's own history, so Ctrl+R in a terminal finds what was
 * run from the launcher. Other shells rewrite their file and would lose it.
 */
export async function addToZshHistory(
  home: string,
  line: string,
  at: number
): Promise<void> {
  if (!/^[\x20-\x7e]+$/.test(line)) return
  const path = posix.join(home, ZSH)
  const before = await readEnd(path)
  if (!before?.length) return
  const timed = /(^|\n): \d+:\d+;/.test(before.toString("latin1").slice(-4096))
  const entry = timed ? `: ${Math.floor(at / 1000)}:0;${line}` : line
  const gap = before.at(-1) === 10 ? "" : "\n"
  await appendFile(path, `${gap}${entry}\n`)
}

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export function userShell(): string {
  const shell = userInfo().shell ?? process.env.SHELL ?? ""
  return /^\/[\w./+-]+$/.test(shell) ? shell : "/bin/zsh"
}

export interface RunResult {
  ok: boolean
  /** The last thing it printed. */
  said: string
}

/** The last line that says something, without colours. */
export function lastLine(output: string): string {
  // oxlint-disable-next-line no-control-regex
  const plain = output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
  const lines = plain.split(/[\r\n]+/).map((line) => line.trim())
  return lines.filter(Boolean).at(-1)?.slice(0, 200) ?? ""
}

/**
 * Runs a command without a window, in the person's own shell so their PATH and
 * aliases work. Nobody can answer it, so it gets no input.
 */
export function runQuietly(
  line: string,
  home: string,
  shell = userShell(),
  limitMs = RUN_MS
): { done: Promise<RunResult>; stop: (now?: boolean) => void } {
  const child = spawn(shell, ["-i", "-l", "-c", line], {
    cwd: home,
    // Its own group, so stopping it also stops what it started.
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, TERM: "dumb", DISABLE_AUTO_UPDATE: "true" },
  })
  let output = ""
  const hear = (chunk: string) => {
    output = (output + chunk).slice(-MAX_OUTPUT)
  }
  child.stdout.setEncoding("utf8").on("data", hear)
  child.stderr.setEncoding("utf8").on("data", hear)
  let late = false
  /** `now` when Ditto quits, and nothing is left to end it later. */
  const stop = (now = false) => {
    if (child.pid === undefined || child.exitCode !== null) return
    const { pid } = child
    const signal = (name: NodeJS.Signals) => {
      try {
        process.kill(-pid, name)
      } catch {
        // It ended by itself.
      }
    }
    // Interactive shells ignore SIGTERM, and end when their terminal hangs up.
    signal("SIGHUP")
    if (now) return signal("SIGKILL")
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null)
        signal("SIGKILL")
    }, 2000).unref()
  }
  const timer = setTimeout(() => {
    late = true
    stop()
  }, limitMs)
  const done = new Promise<RunResult>((resolve) => {
    const finish = (ok: boolean, said: string) => {
      clearTimeout(timer)
      resolve({ ok, said })
    }
    child.once("error", (error) => finish(false, error.message))
    // Not "close": something left running in the background keeps that waiting.
    child.once("exit", (code) =>
      setTimeout(
        () =>
          finish(
            code === 0 && !late,
            late ? "Stopped after 15 minutes" : lastLine(output)
          ),
        50
      )
    )
  })
  return { done, stop }
}

/** Commands running without a window, by their line. */
export class QuietRuns {
  private readonly tries = new Map<string, Set<(now?: boolean) => void>>()

  constructor(
    private readonly home: string,
    private readonly run = runQuietly
  ) {}

  /** How it ended, or null when another try of the same line decides that. */
  async start(line: string): Promise<RunResult | null> {
    const tries = this.tries.get(line) ?? new Set()
    this.tries.set(line, tries)
    // Each sign-in page reports back to the try that opened it, so the earlier
    // ones keep waiting: any of the pages may be the one that gets finished.
    const replaced = isSignIn(line) ? [...tries].slice(0, -2) : [...tries]
    for (const stop of replaced) {
      tries.delete(stop)
      stop()
    }
    const { done, stop } = this.run(line, this.home)
    tries.add(stop)
    const result = await done
    if (!tries.delete(stop)) return null
    if (!result.ok && tries.size > 0) return null
    this.tries.delete(line)
    for (const other of tries) {
      tries.delete(other)
      other()
    }
    return result
  }

  /** Ditto is quitting. */
  stopAll(): void {
    for (const tries of this.tries.values())
      for (const stop of tries) stop(true)
  }
}

/** Terminals that run a .command file they are asked to open. */
export const TERMINALS = ["Terminal", "Ghostty", "iTerm"] as const

/**
 * The file a terminal opens: it runs the command and leaves a shell there, in
 * the folder the command went to. Ctrl+C or a typo can end the shell that runs
 * it, and then `$left` still exists and a new shell takes over.
 */
export const terminalScript = (line: string, shell: string) =>
  [
    "#!/bin/zsh",
    'rm -f -- "$0"',
    "cd ~",
    "left=$(mktemp)",
    "trap : INT",
    // On a line of its own, so a comment or "&" at the end stays the command's.
    // The empty line is for a "\\" at the end, which takes in the next one.
    `${shell} -i -l -c ${quote(`${line}\n\n`)}"rm -f -- '$left'; exec ${shell} -i -l"`,
    '[[ -e "$left" ]] || exit 0',
    'rm -f -- "$left"',
    `exec ${shell} -i -l`,
    "",
  ].join("\n")

export async function openInTerminal(
  line: string,
  terminalPath: string,
  dir: string,
  shell = userShell()
): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = posix.join(dir, `${randomUUID()}.command`)
  await writeFile(file, terminalScript(line, shell), { mode: 0o700 })
  await new Promise<void>((resolve, reject) => {
    execFile("/usr/bin/open", ["-a", terminalPath, file], (error) =>
      error ? reject(error) : resolve()
    )
  })
}
