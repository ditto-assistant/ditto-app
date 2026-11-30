/**
 * Launches a real installed Chromium-family browser (Google Chrome, Edge,
 * Brave, Vivaldi, Chromium) in an isolated temporary profile so Google's
 * sign-in page sees an authentic, trusted browser instead of rejecting
 * Electron's embedded WebView ("This browser or app may not be secure").
 *
 * Security & lifecycle invariants:
 * - Always creates a fresh 0700 temp `--user-data-dir` so the user's daily
 *   browser profile, cookies, and tabs are never read or modified, and no
 *   persistent profile can DBSC-rotate the captured session.
 * - Connects strictly over loopback (`ws://127.0.0.1:<port>/devtools/browser/<id>`)
 *   using Chrome's `DevToolsActivePort` file.
 * - Filters cookies through `selectGoogleMessagesCookies` so only verified
 *   Google Messages auth material leaves this module.
 * - On macOS, closing the last `--app` window leaves the Chrome process alive;
 *   polling `Target.getTargets` detects when all page targets close and shuts
 *   the temporary browser process down immediately.
 * - Every exit path (success, close, cancel, supersede, timeout, launch error)
 *   closes the temporary browser and deletes the temp profile directory.
 */
import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { chmod, mkdtemp, readFile, rm } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import {
  type BrowserCookie,
  selectGoogleMessagesCookies,
} from "./googleMessagesCookies"

export type IsolatedBrowserSignInOutcome =
  | {
      readonly status: "completed"
      readonly result:
        | { readonly ok: true; readonly cookies: Record<string, string> }
        | {
            readonly ok: false
            readonly code: "closed" | "timeout" | "superseded" | "failed"
          }
    }
  | { readonly status: "launch-failed" }

export interface DevToolsEndpoint {
  readonly port: number
  readonly wsPath: string
  readonly url: string
}

export interface CdpWebSocket {
  addEventListener(type: string, listener: (event: unknown) => void): void
  removeEventListener(type: string, listener: (event: unknown) => void): void
  send(data: string): void
  close(): void
}

export interface IsolatedBrowserSignInOptions {
  readonly binaryPath: string
  readonly signInUrl: string
  readonly timeoutMs: number
  readonly pollIntervalMs?: number
  readonly startupTimeoutMs?: number
  readonly zeroPagePollThreshold?: number
  readonly onRegisterCancel?: (
    cancel: (code: "closed" | "superseded") => void
  ) => void
  /** Optional desktop error logger used if deleting the temp profile fails. */
  readonly logError?: (message: string, error?: unknown) => void
  /** Test seam for spawning the browser process. */
  readonly spawnProcess?: (
    binaryPath: string,
    args: readonly string[]
  ) => ChildProcess
  /** Test seam for constructing the CDP WebSocket client. */
  readonly createWebSocket?: (url: string) => CdpWebSocket
  /** Test seam for removing the temporary browser profile directory. */
  readonly removeDir?: (profileDir: string) => Promise<void>
}

const DEFAULT_POLL_INTERVAL_MS = 750
const DEFAULT_STARTUP_TIMEOUT_MS = 15_000
const STARTUP_POLL_INTERVAL_MS = 100
const CDP_CALL_TIMEOUT_MS = 5_000
const BROWSER_CLOSE_TIMEOUT_MS = 1_500
const CHILD_EXIT_GRACE_MS = 2_000
const CHILD_KILL_GRACE_MS = 1_000
const CDP_DISCONNECT_EXIT_GRACE_MS = 1_000
const ZERO_PAGE_CLOSE_POLLS = 20

const DEVTOOLS_PATH_PATTERN = /^\/devtools\/browser\/[A-Za-z0-9._-]+$/

/**
 * Strictly parses Chrome's `<user-data-dir>/DevToolsActivePort` file into a
 * loopback-only WebSocket URL.
 */
export function parseDevToolsActivePort(
  contents: string
): DevToolsEndpoint | null {
  const lines = contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length < 2) return null

  const portLine = lines[0]
  const wsPath = lines[1]
  if (!/^\d{1,5}$/.test(portLine)) return null
  const port = Number(portLine)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  if (!DEVTOOLS_PATH_PATTERN.test(wsPath)) return null

  return {
    port,
    wsPath,
    url: `ws://127.0.0.1:${port}${wsPath}`,
  }
}

/**
 * Command-line arguments for launching a real Chromium-family browser in a
 * clean, isolated sign-in app window without `--enable-automation`.
 */
export function buildIsolatedBrowserArgs(
  profileDir: string,
  signInUrl: string
): string[] {
  return [
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-sync",
    // Suppress Chrome's "unsupported command-line flag" infobar for
    // `--disable-blink-features=AutomationControlled` while keeping the flag
    // active (matches ChromeDriver and backend#5140).
    "--test-type",
    "--disable-blink-features=AutomationControlled",
    "--window-size=560,760",
    `--app=${signInUrl}`,
  ]
}

export interface FindBrowsersDeps {
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly homeDir?: string
  readonly fileExists?: (path: string) => boolean
}

/**
 * Returns installed Chromium-family browser binaries in priority order.
 * Prefers official Google Chrome / Edge / Brave builds that pass Google
 * Account browser-security checks and support passkeys / Touch ID.
 */
export function findInstalledChromiumBrowsers(
  deps: FindBrowsersDeps = {}
): string[] {
  const platform = deps.platform ?? process.platform
  const env = deps.env ?? process.env
  const home = deps.homeDir ?? homedir()
  const fileExists = deps.fileExists ?? existsSync
  const candidates: string[] = []

  if (platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      join(
        home,
        "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
      ),
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      join(home, "Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
      "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
      join(home, "Applications/Vivaldi.app/Contents/MacOS/Vivaldi"),
      "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      join(
        home,
        "Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary"
      ),
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      join(home, "Applications/Chromium.app/Contents/MacOS/Chromium")
    )
  } else if (platform === "win32") {
    const roots = [
      env.LOCALAPPDATA,
      env.PROGRAMFILES,
      env["PROGRAMFILES(X86)"],
    ].filter((value): value is string => Boolean(value))
    const relativePaths = [
      join("Google", "Chrome", "Application", "chrome.exe"),
      join("Microsoft", "Edge", "Application", "msedge.exe"),
      join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      join("Vivaldi", "Application", "vivaldi.exe"),
      join("Chromium", "Application", "chrome.exe"),
    ]
    for (const rel of relativePaths) {
      for (const root of roots) {
        candidates.push(join(root, rel))
      }
    }
  } else {
    const searchDirs = [
      ...(env.PATH ? env.PATH.split(delimiter).filter(Boolean) : []),
      "/usr/bin",
      "/usr/local/bin",
      "/snap/bin",
    ]
    const binaryNames = [
      "google-chrome",
      "google-chrome-stable",
      "microsoft-edge",
      "microsoft-edge-stable",
      "brave-browser",
      "vivaldi",
      "chromium",
      "chromium-browser",
    ]
    for (const name of binaryNames) {
      for (const dir of searchDirs) {
        candidates.push(join(dir, name))
      }
    }
  }

  const seen = new Set<string>()
  const installed: string[] = []
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue
    seen.add(candidate)
    if (fileExists(candidate)) installed.push(candidate)
  }
  return installed
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function waitForChildExit(
  child: ChildProcess,
  timeoutMs: number
): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true)
  }
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit)
      resolve(false)
    }, timeoutMs)
    const onExit = () => {
      clearTimeout(timer)
      resolve(true)
    }
    child.once("exit", onExit)
  })
}

async function shutdownBrowserProcess(
  child: ChildProcess,
  closeViaCdp?: () => Promise<void>
): Promise<void> {
  if (closeViaCdp) {
    try {
      await Promise.race([closeViaCdp(), delay(BROWSER_CLOSE_TIMEOUT_MS)])
    } catch {
      // Fall through to signal termination if CDP is already closed.
    }
  }
  if (await waitForChildExit(child, CHILD_EXIT_GRACE_MS)) return
  try {
    child.kill("SIGTERM")
  } catch {
    return
  }
  if (await waitForChildExit(child, CHILD_KILL_GRACE_MS)) return
  try {
    child.kill("SIGKILL")
  } catch {
    // Already exited.
  }
  await waitForChildExit(child, 500)
}

async function removeProfileDir(
  profileDir: string,
  logError: (message: string, error?: unknown) => void,
  removeDir: (dir: string) => Promise<void>
): Promise<void> {
  try {
    await removeDir(profileDir)
  } catch (error) {
    try {
      logError(
        `Failed to delete Google Messages sign-in temp profile ${profileDir}`,
        error
      )
    } catch {
      // Best-effort cleanup must never reject if logging itself fails.
    }
  }
}

interface CdpClient {
  call<T>(method: string, params?: Record<string, unknown>): Promise<T>
  close(): void
  onClose(listener: () => void): void
}

function connectCdp(
  wsUrl: string,
  timeoutMs: number,
  createWebSocket: (url: string) => CdpWebSocket
): Promise<CdpClient> {
  return new Promise<CdpClient>((resolve, reject) => {
    let ws: CdpWebSocket
    try {
      ws = createWebSocket(wsUrl)
    } catch (error) {
      reject(error)
      return
    }

    let opened = false
    let closed = false
    let nextId = 0
    const pending = new Map<
      number,
      {
        resolve: (value: unknown) => void
        reject: (error: Error) => void
        timer: ReturnType<typeof setTimeout>
      }
    >()
    const closeListeners = new Set<() => void>()

    const openTimer = setTimeout(() => {
      if (opened) return
      closed = true
      try {
        ws.close()
      } catch {
        // Ignore close errors while timing out.
      }
      reject(new Error("CDP WebSocket open timed out"))
    }, timeoutMs)

    const rejectAllPending = (reason: string) => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error(reason))
      }
      pending.clear()
    }

    const onOpen = () => {
      if (closed) return
      opened = true
      clearTimeout(openTimer)
      resolve({
        call<T>(method: string, params: Record<string, unknown> = {}) {
          if (closed) return Promise.reject(new Error("CDP socket closed"))
          const id = ++nextId
          return new Promise<T>((res, rej) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              rej(new Error(`CDP ${method} timed out`))
            }, CDP_CALL_TIMEOUT_MS)
            pending.set(id, {
              resolve: (value) => res(value as T),
              reject: rej,
              timer,
            })
            try {
              ws.send(JSON.stringify({ id, method, params }))
            } catch (error) {
              clearTimeout(timer)
              pending.delete(id)
              rej(error instanceof Error ? error : new Error(String(error)))
            }
          })
        },
        close() {
          if (closed) return
          closed = true
          rejectAllPending("CDP socket closed")
          try {
            ws.close()
          } catch {
            // Ignore close errors.
          }
        },
        onClose(listener) {
          if (closed) {
            listener()
            return
          }
          closeListeners.add(listener)
        },
      })
    }

    const onMessage = (event: unknown) => {
      const raw =
        typeof event === "object" && event !== null && "data" in event
          ? (event as { data: unknown }).data
          : event
      let message: {
        id?: number
        result?: unknown
        error?: { message?: string }
      }
      try {
        message = JSON.parse(String(raw)) as {
          id?: number
          result?: unknown
          error?: { message?: string }
        }
      } catch {
        return
      }
      if (typeof message.id !== "number") return
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error) {
        entry.reject(new Error(message.error.message ?? "CDP command failed"))
      } else {
        entry.resolve(message.result)
      }
    }

    const onError = () => {
      clearTimeout(openTimer)
      if (!opened) {
        closed = true
        reject(new Error("CDP WebSocket connection failed"))
      }
    }

    const onClose = () => {
      clearTimeout(openTimer)
      const wasOpened = opened
      closed = true
      rejectAllPending("CDP socket closed")
      if (!wasOpened) {
        reject(new Error("CDP WebSocket closed before opening"))
        return
      }
      for (const listener of [...closeListeners]) {
        listener()
      }
      closeListeners.clear()
    }

    ws.addEventListener("open", onOpen)
    ws.addEventListener("message", onMessage)
    ws.addEventListener("error", onError)
    ws.addEventListener("close", onClose)
  })
}

async function waitForDevToolsEndpoint(
  profileDir: string,
  child: ChildProcess,
  timeoutMs: number,
  isCancelled: () => boolean
): Promise<DevToolsEndpoint | null> {
  const portFile = join(profileDir, "DevToolsActivePort")
  const deadline = Date.now() + timeoutMs
  let exited = child.exitCode !== null || child.signalCode !== null
  const onExit = () => {
    exited = true
  }
  child.once("exit", onExit)
  child.once("error", onExit)

  try {
    while (Date.now() < deadline && !exited && !isCancelled()) {
      try {
        const contents = await readFile(portFile, "utf8")
        const parsed = parseDevToolsActivePort(contents)
        if (parsed) return parsed
      } catch {
        // File not created yet.
      }
      await delay(STARTUP_POLL_INTERVAL_MS)
    }
    return null
  } finally {
    child.removeListener("exit", onExit)
    child.removeListener("error", onExit)
  }
}

/**
 * Runs Google Messages sign-in inside a fresh, isolated Chromium-family
 * browser window and returns the filtered Google auth cookies once Messages
 * for web sets `OSID`.
 */
export async function signInWithIsolatedBrowser(
  options: IsolatedBrowserSignInOptions
): Promise<IsolatedBrowserSignInOutcome> {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const startupTimeoutMs =
    options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS
  const spawnProcess =
    options.spawnProcess ??
    ((binaryPath: string, args: readonly string[]) =>
      spawn(binaryPath, [...args], { stdio: "ignore", windowsHide: false }))
  // Node/Electron main-process WebSocket (undici) sends no `Origin` header, so
  // Chrome 111+ accepts our loopback CDP handshake without weakening security
  // via `--remote-allow-origins=*` (which would expose CDP to browser tabs).
  const createWebSocket =
    options.createWebSocket ??
    ((url: string) => new WebSocket(url) as unknown as CdpWebSocket)
  const logError =
    options.logError ??
    ((message: string, error?: unknown) => console.error(message, error))
  const removeDir =
    options.removeDir ??
    ((dir: string) =>
      rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 150,
      }))
  const cleanupProfile = (dir: string) =>
    removeProfileDir(dir, logError, removeDir)

  let cancelledCode: "closed" | "superseded" | null = null
  let activeCancel: ((code: "closed" | "superseded") => void) | null = null
  options.onRegisterCancel?.((code) => {
    cancelledCode = code
    activeCancel?.(code)
  })

  let profileDir: string
  try {
    profileDir = await mkdtemp(join(tmpdir(), "ditto-google-messages-"))
    await chmod(profileDir, 0o700).catch(() => {
      // POSIX mode bits are not enforced on Windows.
    })
  } catch {
    return { status: "launch-failed" }
  }

  if (cancelledCode !== null) {
    await cleanupProfile(profileDir)
    return {
      status: "completed",
      result: { ok: false, code: cancelledCode },
    }
  }

  let child: ChildProcess
  try {
    child = spawnProcess(
      options.binaryPath,
      buildIsolatedBrowserArgs(profileDir, options.signInUrl)
    )
  } catch {
    await cleanupProfile(profileDir)
    return { status: "launch-failed" }
  }

  // Swallow async spawn errors (e.g., ENOENT/EACCES) so they never crash main.
  let spawnErrored = false
  child.on("error", () => {
    spawnErrored = true
  })

  const endpoint = await waitForDevToolsEndpoint(
    profileDir,
    child,
    startupTimeoutMs,
    () => cancelledCode !== null || spawnErrored
  )

  if (cancelledCode !== null) {
    await shutdownBrowserProcess(child)
    await cleanupProfile(profileDir)
    return {
      status: "completed",
      result: { ok: false, code: cancelledCode },
    }
  }

  if (!endpoint || spawnErrored) {
    await shutdownBrowserProcess(child)
    await cleanupProfile(profileDir)
    return { status: "launch-failed" }
  }

  let cdp: CdpClient
  try {
    cdp = await connectCdp(endpoint.url, CDP_CALL_TIMEOUT_MS, createWebSocket)
  } catch {
    await shutdownBrowserProcess(child)
    await cleanupProfile(profileDir)
    if (cancelledCode !== null) {
      return {
        status: "completed",
        result: { ok: false, code: cancelledCode },
      }
    }
    return { status: "launch-failed" }
  }

  if (cancelledCode !== null) {
    await shutdownBrowserProcess(child, () =>
      cdp.call("Browser.close").then(() => undefined)
    )
    cdp.close()
    await cleanupProfile(profileDir)
    return {
      status: "completed",
      result: { ok: false, code: cancelledCode },
    }
  }

  const zeroPagePollThreshold =
    options.zeroPagePollThreshold ?? ZERO_PAGE_CLOSE_POLLS

  return new Promise<IsolatedBrowserSignInOutcome>((resolve) => {
    let settled = false
    let sawPageTarget = false
    let consecutiveZeroPagePolls = 0
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null
    let disconnectTimer: ReturnType<typeof setTimeout> | null = null

    const finishOutcome = (outcome: IsolatedBrowserSignInOutcome) => {
      if (settled) return
      settled = true
      if (pollTimer !== null) clearTimeout(pollTimer)
      if (timeoutTimer !== null) clearTimeout(timeoutTimer)
      if (disconnectTimer !== null) clearTimeout(disconnectTimer)
      child.removeListener("exit", onProcessExit)
      void shutdownBrowserProcess(child, () =>
        cdp.call("Browser.close").then(() => undefined)
      )
        .finally(() => {
          cdp.close()
          return cleanupProfile(profileDir)
        })
        .finally(() => resolve(outcome))
    }

    const finish = (
      result:
        | { readonly ok: true; readonly cookies: Record<string, string> }
        | {
            readonly ok: false
            readonly code: "closed" | "timeout" | "superseded" | "failed"
          }
    ) => finishOutcome({ status: "completed", result })

    const onProcessExit = () => {
      if (!sawPageTarget) {
        finishOutcome({ status: "launch-failed" })
        return
      }
      const cleanExit = child.signalCode === null && child.exitCode === 0
      finish({ ok: false, code: cleanExit ? "closed" : "failed" })
    }

    activeCancel = (code) => finish({ ok: false, code })
    child.once("exit", onProcessExit)
    cdp.onClose(() => {
      if (settled) return
      if (child.exitCode !== null || child.signalCode !== null) {
        onProcessExit()
        return
      }
      // The CDP socket often closes slightly before the OS reports child exit.
      // Give the exit event a brief window to classify clean close vs crash.
      disconnectTimer = setTimeout(() => {
        if (!sawPageTarget) {
          finishOutcome({ status: "launch-failed" })
        } else {
          finish({ ok: false, code: "failed" })
        }
      }, CDP_DISCONNECT_EXIT_GRACE_MS)
    })

    const pollOnce = async (): Promise<boolean> => {
      if (settled) return true
      try {
        const cookieResult = await cdp.call<{
          cookies?: readonly BrowserCookie[]
        }>("Storage.getCookies")
        if (settled) return true
        const selection = selectGoogleMessagesCookies(
          cookieResult?.cookies ?? []
        )
        if (selection.ready) {
          finish({ ok: true, cookies: { ...selection.cookies } })
          return true
        }

        const targetResult = await cdp.call<{
          targetInfos?: readonly { type?: string }[]
        }>("Target.getTargets")
        if (settled) return true
        const pageCount = (targetResult?.targetInfos ?? []).filter(
          (target) => target.type === "page"
        ).length
        if (pageCount > 0) {
          sawPageTarget = true
          consecutiveZeroPagePolls = 0
        } else if (sawPageTarget) {
          // On macOS, closing the last app window leaves the Chrome process
          // running; shut it down immediately once all page targets are gone.
          finish({ ok: false, code: "closed" })
          return true
        } else {
          consecutiveZeroPagePolls += 1
          if (consecutiveZeroPagePolls >= zeroPagePollThreshold) {
            finishOutcome({ status: "launch-failed" })
            return true
          }
        }
      } catch {
        // Transient CDP error while closing or navigating; exit/close handlers
        // settle permanent disconnects.
      }
      return settled
    }

    const schedulePoll = () => {
      if (settled) return
      pollTimer = setTimeout(() => {
        void pollOnce().then((done) => {
          if (!done) schedulePoll()
        })
      }, pollIntervalMs)
    }

    timeoutTimer = setTimeout(
      () => finish({ ok: false, code: "timeout" }),
      options.timeoutMs
    )

    void pollOnce().then((done) => {
      if (!done) schedulePoll()
    })
  })
}
