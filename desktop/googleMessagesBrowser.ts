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
import { execFile, spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import { chmod, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  type FindBrowsersDeps,
  findInstalledChromiumBrowsers,
} from "./chromiumDiscovery"
import {
  type BrowserCookie,
  selectGoogleMessagesCookies,
} from "./googleMessagesCookies"

export { type FindBrowsersDeps, findInstalledChromiumBrowsers }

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
  /** Google Messages requires private browsing even in an ephemeral profile. */
  readonly privateWindow?: boolean
  readonly timeoutMs: number
  readonly pollIntervalMs?: number
  readonly startupTimeoutMs?: number
  readonly zeroPagePollThreshold?: number
  /** Optional cookie selector override (defaults to Google Messages auth cookies). */
  readonly selectCookies?: (cookies: Iterable<BrowserCookie>) => {
    readonly ready: boolean
    readonly cookies: Readonly<Record<string, string>>
  }
  /** Optional prefix for the 0700 temporary profile directory. */
  readonly profilePrefix?: string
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
  signInUrl: string,
  privateWindow = false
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
    privateWindow ? "--no-startup-window" : `--app=${signInUrl}`,
  ]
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
  if (process.platform === "win32" && typeof child.pid === "number") {
    await new Promise<void>((done) => {
      execFile(
        "taskkill",
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true, timeout: 3_000 },
        () => done()
      )
    })
  }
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
        maxRetries: process.platform === "win32" ? 10 : 5,
        retryDelay: process.platform === "win32" ? 250 : 150,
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
    profileDir = await mkdtemp(
      join(tmpdir(), options.profilePrefix ?? "ditto-google-messages-")
    )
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
      buildIsolatedBrowserArgs(
        profileDir,
        options.signInUrl,
        options.privateWindow
      )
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

  let browserContextId: string | undefined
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

  // A fresh user-data-dir alone still opens a regular Chrome session.
  // Create the private context ourselves so the login, cookie selection and
  // window-close detection all refer to that same context.
  if (options.privateWindow && cancelledCode === null) {
    try {
      const context = await cdp.call<{ browserContextId: string }>(
        "Target.createBrowserContext",
        { disposeOnDetach: true }
      )
      if (
        typeof context?.browserContextId !== "string" ||
        !context.browserContextId
      )
        throw new Error("Missing private browser context")
      browserContextId = context.browserContextId
      if (cancelledCode === null) {
        await cdp.call("Target.createTarget", {
          browserContextId,
          url: options.signInUrl,
          newWindow: true,
          width: 560,
          height: 760,
        })
      }
    } catch {
      await shutdownBrowserProcess(child, () =>
        cdp.call("Browser.close").then(() => undefined)
      )
      cdp.close()
      await cleanupProfile(profileDir)
      return cancelledCode === null
        ? { status: "launch-failed" }
        : { status: "completed", result: { ok: false, code: cancelledCode } }
    }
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
        // A login can finish in the same poll that loses its last page.
        // A disposed private context can also reject the final read. Still
        // check for a closed window then, without consulting the default jar.
        const cookieResult = await cdp
          .call<{
            cookies?: readonly BrowserCookie[]
          }>("Storage.getCookies", browserContextId ? { browserContextId } : {})
          .catch(() => undefined)
        if (settled) return true
        if (cookieResult) {
          const selectCookies =
            options.selectCookies ?? selectGoogleMessagesCookies
          const selection = selectCookies(cookieResult?.cookies ?? [])
          if (selection.ready) {
            finish({ ok: true, cookies: { ...selection.cookies } })
            return true
          }
        }
        const targetResult = await cdp.call<{
          targetInfos?: readonly { type?: string; browserContextId?: string }[]
        }>("Target.getTargets")
        if (settled) return true
        const pageCount = (targetResult?.targetInfos ?? []).filter(
          (target) =>
            target.type === "page" &&
            (!browserContextId || target.browserContextId === browserContextId)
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
