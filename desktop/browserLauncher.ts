import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { constants as fsConstants } from "node:fs"
import * as fsp from "node:fs/promises"
import os from "node:os"
import { join, resolve } from "node:path"

export const BROWSER_LAUNCHER_APP_NAME = "Ditto Browser.app"
export const BROWSER_LAUNCHER_EXECUTABLE = "DittoBrowser"
export const BROWSER_LAUNCHER_BUNDLE_ID = "ai.heyditto.browser"
export const BROWSER_LAUNCHER_URL_SCHEME = "ditto"
export const BROWSER_LAUNCHER_OPEN_URL = "ditto://open-browser"
export const PENDING_LAUNCH_TTL_MS = 30_000

const BUNDLE_ID_PLIST_PATTERN =
  /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>\s*ai\.heyditto\.browser\s*<\/string>/

export interface BrowserLauncherRuntimeLike {
  launch(options?: Record<string, unknown>): Promise<unknown>
  getWindowBounds(targetId?: string): Promise<{
    windowId: number
    targetId: string
    bounds: {
      left?: number
      top?: number
      width?: number
      height?: number
      windowState?: string
    }
  }>
  setWindowState(
    state: "normal" | "minimized" | "fullscreen",
    targetId?: string
  ): Promise<unknown>
  sendCdp?(
    method: string,
    params?: Record<string, unknown>,
    opts?: { sessionId?: string; timeoutMs?: number }
  ): Promise<unknown>
}

export interface BrowserLauncherStatus {
  supported: boolean
  platform: string
  bundled: boolean
  installed: boolean
  needsUpdate: boolean
  bundleId: string
  installedPath: string | null
  targetDir: string | null
}

export type BrowserLauncherHandoffResult =
  | { ok: true; launched: true; value: unknown }
  | { ok: true; deferred: true }
  | {
      ok: false
      code:
        | "ignored"
        | "closed"
        | "device_revoked"
        | "feature_disabled"
        | "launch_failed"
      error?: string
    }

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Strictly parses incoming `ditto://` URLs for the Ditto Browser.app launcher
 * handoff. Accepts ONLY `ditto://open-browser` (with optional trailing slash)
 * and rejects any query string, fragment, credentials, port, or subpath so
 * untrusted web links cannot inject Chrome URLs or startup flags.
 */
export function parseDittoBrowserLaunchUrl(
  rawUrl: unknown
): { ok: true; action: "open-browser" } | { ok: false } {
  if (typeof rawUrl !== "string" || hasControlChar(rawUrl)) return { ok: false }
  const trimmed = rawUrl.trim()
  if (!trimmed) return { ok: false }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false }
  }

  if (parsed.protocol !== `${BROWSER_LAUNCHER_URL_SCHEME}:`) {
    return { ok: false }
  }
  if (parsed.hostname.toLowerCase() !== "open-browser") {
    return { ok: false }
  }
  if (parsed.pathname !== "" && parsed.pathname !== "/") {
    return { ok: false }
  }
  if (
    parsed.search !== "" ||
    parsed.hash !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== ""
  ) {
    return { ok: false }
  }

  return { ok: true, action: "open-browser" }
}

export function extractDittoBrowserLaunchUrlFromArgv(
  argv: readonly string[]
): string | null {
  for (const arg of argv) {
    if (parseDittoBrowserLaunchUrl(arg).ok) {
      return arg.trim()
    }
  }
  return null
}

export function resolveBundledBrowserLauncherPath(options: {
  isPackaged: boolean
  resourcesPath: string
  desktopMainDir: string
}): string {
  return options.isPackaged
    ? join(options.resourcesPath, "channel-sidecars", BROWSER_LAUNCHER_APP_NAME)
    : resolve(
        options.desktopMainDir,
        "../../desktop/runtime/native/bin",
        BROWSER_LAUNCHER_APP_NAME
      )
}

/**
 * Launches or focuses the Ditto-owned Chrome profile strictly through the
 * existing `BrowserRuntime` seam — zero duplicated Chrome or profile discovery.
 */
export async function openOrFocusLocalBrowser(
  runtime: BrowserLauncherRuntimeLike,
  options: {
    activatePid?: (pid: number) => Promise<void> | void
    logError?: (message: string, error?: unknown) => void
  } = {}
): Promise<unknown> {
  const status = await runtime.launch({})
  const logError = options.logError ?? (() => {})

  try {
    const windowInfo = await runtime.getWindowBounds()
    if (windowInfo?.bounds?.windowState === "minimized") {
      await runtime.setWindowState("normal", windowInfo.targetId)
    }
    if (typeof runtime.sendCdp === "function" && windowInfo?.targetId) {
      await runtime.sendCdp("Target.activateTarget", {
        targetId: windowInfo.targetId,
      })
    }
  } catch (error) {
    // Best-effort focus: a freshly started browser may not have a focusable
    // page target yet, and focusing must never fail a successful launch.
    logError("Ditto Browser window focus step failed", error)
  }

  const pid =
    status && typeof status === "object" && "pid" in status
      ? (status as { pid?: unknown }).pid
      : null
  if (
    typeof pid === "number" &&
    Number.isInteger(pid) &&
    pid > 1 &&
    options.activatePid
  ) {
    try {
      await options.activatePid(pid)
    } catch (error) {
      logError("Ditto Browser macOS PID activation failed", error)
    }
  }

  return status
}

/**
 * Uses the signed bundled `Ditto Browser.app` executable in `--activate-pid`
 * mode on macOS to bring ONLY Ditto's own Chrome child PID to the foreground
 * without touching any other Chrome profile or triggering TCC prompts.
 */
export function createBundledLauncherPidActivator(options: {
  platform?: string
  getBundledAppPath: () => string
}): (pid: number) => Promise<void> {
  const platform = options.platform ?? process.platform
  return async (pid: number) => {
    if (platform !== "darwin") return
    if (!Number.isInteger(pid) || pid <= 1) return
    const binaryPath = join(
      options.getBundledAppPath(),
      "Contents",
      "MacOS",
      BROWSER_LAUNCHER_EXECUTABLE
    )
    let stat: Awaited<ReturnType<typeof fsp.lstat>>
    try {
      stat = await fsp.lstat(binaryPath)
    } catch {
      return
    }
    if (stat.isSymbolicLink() || !stat.isFile()) return

    await new Promise<void>((resolveDone) => {
      execFile(
        binaryPath,
        ["--activate-pid", String(pid)],
        { timeout: 3_000 },
        () => resolveDone()
      )
    })
  }
}

export interface BrowserLauncherCoordinator {
  isAvailable(): boolean
  setAvailable(
    nextAvailable: boolean
  ): Promise<BrowserLauncherHandoffResult | null>
  handleIncomingUrl(rawUrl: unknown): Promise<BrowserLauncherHandoffResult>
  clearPending(): void
}

/**
 * Coordinates `ditto://open-browser` handoffs against the `local_computers`
 * feature gate, device revocation state, and cold-launch startup timing.
 *
 * Fails closed (`available = false`) by default. A cold-launch handoff arriving
 * before `local_computers` has resolved in the renderer is held briefly
 * (`pendingTtlMs`) and executed only if `setAvailable(true)` arrives in time.
 */
export function createBrowserLauncherCoordinator(options: {
  openOrFocus: () => Promise<unknown>
  isClosed?: () => boolean
  isRevoking?: () => boolean
  now?: () => number
  pendingTtlMs?: number
  logError?: (message: string, error?: unknown) => void
}): BrowserLauncherCoordinator {
  const isClosed = options.isClosed ?? (() => false)
  const isRevoking = options.isRevoking ?? (() => false)
  const now = options.now ?? (() => Date.now())
  const pendingTtlMs = options.pendingTtlMs ?? PENDING_LAUNCH_TTL_MS
  const logError = options.logError ?? (() => {})

  let available = false
  let hasBeenEnabled = false
  let pendingLaunchAt: number | null = null
  let inFlight: Promise<BrowserLauncherHandoffResult> | null = null

  const runOpenOrFocus = (): Promise<BrowserLauncherHandoffResult> => {
    if (inFlight) return inFlight
    const op = (async (): Promise<BrowserLauncherHandoffResult> => {
      if (isClosed()) return { ok: false, code: "closed" }
      if (isRevoking()) return { ok: false, code: "device_revoked" }
      try {
        const value = await options.openOrFocus()
        return { ok: true, launched: true, value }
      } catch (error) {
        logError("Ditto Browser launch handoff failed", error)
        return {
          ok: false,
          code: "launch_failed",
          error: error instanceof Error ? error.message : String(error),
        }
      }
    })().finally(() => {
      if (inFlight === op) inFlight = null
    })
    inFlight = op
    return op
  }

  return {
    isAvailable: () => available,
    clearPending() {
      pendingLaunchAt = null
    },
    async setAvailable(nextAvailable: boolean) {
      const enabled = Boolean(nextAvailable)
      if (!enabled) {
        if (available) {
          // Explicit transition from enabled -> disabled (sign-out or flag off)
          // cancels any queued request immediately.
          pendingLaunchAt = null
        }
        available = false
        return null
      }

      available = true
      hasBeenEnabled = true
      if (pendingLaunchAt === null) return null

      const ageMs = now() - pendingLaunchAt
      pendingLaunchAt = null
      if (ageMs < 0 || ageMs > pendingTtlMs) return null
      if (isClosed()) return { ok: false, code: "closed" }
      if (isRevoking()) return { ok: false, code: "device_revoked" }
      return runOpenOrFocus()
    },
    async handleIncomingUrl(rawUrl: unknown) {
      if (!parseDittoBrowserLaunchUrl(rawUrl).ok) {
        return { ok: false, code: "ignored" }
      }
      if (isClosed()) return { ok: false, code: "closed" }
      if (isRevoking()) return { ok: false, code: "device_revoked" }
      if (available) {
        return runOpenOrFocus()
      }
      if (!hasBeenEnabled) {
        if (pendingLaunchAt === null) {
          pendingLaunchAt = now()
        }
        return { ok: true, deferred: true }
      }
      return { ok: false, code: "feature_disabled" }
    },
  }
}

async function bundleDigest(directory: string): Promise<string> {
  const hash = createHash("sha256")
  async function visit(relative: string): Promise<void> {
    const file = join(directory, relative)
    const stat = await fsp.lstat(file)
    const kind = stat.isDirectory()
      ? "dir"
      : stat.isSymbolicLink()
        ? "symlink"
        : stat.isFile()
          ? "file"
          : "other"
    // Exclude umask-sensitive group/other permission bits so copying into
    // /Applications or ~/Applications under a stricter umask never triggers
    // false integrity_mismatch or stale needsUpdate readings.
    const executable = stat.isFile() && (stat.mode & 0o111) !== 0
    hash.update(JSON.stringify([relative, kind, executable]))
    if (stat.isDirectory()) {
      for (const name of (await fsp.readdir(file)).sort()) {
        await visit(join(relative, name))
      }
    } else if (stat.isSymbolicLink()) {
      hash.update(await fsp.readlink(file))
    } else if (stat.isFile()) {
      hash.update(await fsp.readFile(file))
    } else {
      throw new Error("Unsupported Ditto Browser bundle file.")
    }
  }
  await visit("")
  return hash.digest("hex")
}

async function hasExpectedBundleIdentifier(appDir: string): Promise<boolean> {
  let stat: Awaited<ReturnType<typeof fsp.lstat>>
  try {
    stat = await fsp.lstat(appDir)
  } catch {
    return false
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return false

  const plistPath = join(appDir, "Contents", "Info.plist")
  let plistStat: Awaited<ReturnType<typeof fsp.lstat>>
  try {
    plistStat = await fsp.lstat(plistPath)
  } catch {
    return false
  }
  if (plistStat.isSymbolicLink() || !plistStat.isFile()) return false

  const plistContent = await fsp.readFile(plistPath, "utf8")
  return BUNDLE_ID_PLIST_PATTERN.test(plistContent)
}

async function isValidBundledApp(appDir: string): Promise<boolean> {
  if (!(await hasExpectedBundleIdentifier(appDir))) return false
  const execPath = join(
    appDir,
    "Contents",
    "MacOS",
    BROWSER_LAUNCHER_EXECUTABLE
  )
  try {
    const stat = await fsp.lstat(execPath)
    return !stat.isSymbolicLink() && stat.isFile()
  } catch {
    return false
  }
}

async function isDirectoryWritable(dirPath: string): Promise<boolean> {
  try {
    const stat = await fsp.lstat(dirPath)
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false
    await fsp.access(dirPath, fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

function makeCodedError(
  code: string,
  message: string
): Error & { code: string } {
  const error = new Error(message) as Error & { code: string }
  error.code = code
  return error
}

export interface BrowserLauncherInstaller {
  status(): Promise<BrowserLauncherStatus>
  install(): Promise<BrowserLauncherStatus>
  uninstall(): Promise<BrowserLauncherStatus>
}

/**
 * Explicit, user-initiated installer for copying the signed, stapled
 * `Ditto Browser.app` bundle out of Ditto Desktop into `/Applications` (falling
 * back to `~/Applications` if `/Applications` is not writable). Never invoked
 * automatically.
 */
export function createBrowserLauncherInstaller(options: {
  getBundledAppPath: () => string
  platform?: string
  homeDir?: string
  systemApplicationsDir?: string
  userApplicationsDir?: string
}): BrowserLauncherInstaller {
  const platform = options.platform ?? process.platform
  const homeDir = options.homeDir ?? os.homedir()
  const systemAppsDir = options.systemApplicationsDir ?? "/Applications"
  const userAppsDir =
    options.userApplicationsDir ?? join(homeDir, "Applications")
  const candidateDirs =
    systemAppsDir === userAppsDir
      ? [systemAppsDir]
      : [systemAppsDir, userAppsDir]

  const findInstalled = async (): Promise<{
    dir: string
    appPath: string
  } | null> => {
    for (const dir of candidateDirs) {
      const candidate = join(dir, BROWSER_LAUNCHER_APP_NAME)
      if (await hasExpectedBundleIdentifier(candidate)) {
        return { dir, appPath: candidate }
      }
    }
    return null
  }

  const pickWritableTargetDir = async (): Promise<string> => {
    if (await isDirectoryWritable(systemAppsDir)) {
      return systemAppsDir
    }
    return userAppsDir
  }

  const status = async (): Promise<BrowserLauncherStatus> => {
    if (platform !== "darwin") {
      return {
        supported: false,
        platform,
        bundled: false,
        installed: false,
        needsUpdate: false,
        bundleId: BROWSER_LAUNCHER_BUNDLE_ID,
        installedPath: null,
        targetDir: null,
      }
    }

    const bundledPath = options.getBundledAppPath()
    const bundled = await isValidBundledApp(bundledPath)
    const installedEntry = await findInstalled()
    const targetDir = installedEntry?.dir ?? (await pickWritableTargetDir())

    let needsUpdate = false
    if (bundled && installedEntry) {
      try {
        const [bundledHash, installedHash] = await Promise.all([
          bundleDigest(bundledPath),
          bundleDigest(installedEntry.appPath),
        ])
        needsUpdate = bundledHash !== installedHash
      } catch {
        needsUpdate = true
      }
    }

    return {
      supported: true,
      platform,
      bundled,
      installed: Boolean(installedEntry),
      needsUpdate,
      bundleId: BROWSER_LAUNCHER_BUNDLE_ID,
      installedPath: installedEntry?.appPath ?? null,
      targetDir,
    }
  }

  const install = async (): Promise<BrowserLauncherStatus> => {
    if (platform !== "darwin") {
      throw makeCodedError(
        "unsupported",
        "Ditto Browser.app is only available on macOS."
      )
    }

    const bundledPath = options.getBundledAppPath()
    if (!(await isValidBundledApp(bundledPath))) {
      throw makeCodedError(
        "launcher_not_bundled",
        "Ditto Browser.app is not included in this build."
      )
    }

    const existing = await findInstalled()
    let targetDir: string
    if (existing) {
      if (!(await isDirectoryWritable(existing.dir))) {
        throw makeCodedError(
          "applications_not_writable",
          `Cannot update Ditto Browser.app in ${existing.dir}.`
        )
      }
      targetDir = existing.dir
    } else {
      targetDir = await pickWritableTargetDir()
    }

    if (targetDir === userAppsDir) {
      await fsp.mkdir(userAppsDir, { recursive: true, mode: 0o755 })
    }
    if (!(await isDirectoryWritable(targetDir))) {
      throw makeCodedError(
        "applications_not_writable",
        `Cannot write to ${targetDir}.`
      )
    }

    const destination = join(targetDir, BROWSER_LAUNCHER_APP_NAME)
    let destStat: Awaited<ReturnType<typeof fsp.lstat>> | null = null
    try {
      destStat = await fsp.lstat(destination)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error
    }
    if (destStat) {
      if (destStat.isSymbolicLink()) {
        throw makeCodedError(
          "unsafe_destination",
          `Refusing to overwrite symlinked path at ${destination}.`
        )
      }
      if (!(await hasExpectedBundleIdentifier(destination))) {
        throw makeCodedError(
          "destination_conflict",
          `Another app already exists at ${destination}.`
        )
      }
    }

    const expectedDigest = await bundleDigest(bundledPath)
    const stagingDir = await fsp.mkdtemp(
      join(targetDir, ".ditto-browser-install-")
    )
    const stagedApp = join(stagingDir, BROWSER_LAUNCHER_APP_NAME)
    const backupApp = join(stagingDir, "previous.app")
    let movedExistingToBackup = false
    let preserveStagingDir = false

    try {
      await fsp.cp(bundledPath, stagedApp, {
        recursive: true,
        verbatimSymlinks: true,
      })
      const copiedDigest = await bundleDigest(stagedApp)
      if (copiedDigest !== expectedDigest) {
        throw makeCodedError(
          "integrity_mismatch",
          "Ditto Browser.app changed during installation. Try again."
        )
      }
      if (destStat) {
        await fsp.rename(destination, backupApp)
        movedExistingToBackup = true
        if (!(await hasExpectedBundleIdentifier(backupApp))) {
          throw makeCodedError(
            "destination_conflict",
            `Another app already exists at ${destination}.`
          )
        }
      }
      await fsp.rename(stagedApp, destination)
      movedExistingToBackup = false
    } catch (error) {
      if (movedExistingToBackup) {
        try {
          await fsp.rename(backupApp, destination)
        } catch {
          // Preserve the staging directory so the user's previous app bundle
          // in backupApp is never deleted when rollback fails.
          preserveStagingDir = true
        }
      }
      throw error
    } finally {
      if (!preserveStagingDir) {
        await fsp.rm(stagingDir, { recursive: true, force: true })
      }
    }

    return status()
  }

  const uninstall = async (): Promise<BrowserLauncherStatus> => {
    if (platform !== "darwin") {
      return status()
    }
    for (const dir of candidateDirs) {
      const candidate = join(dir, BROWSER_LAUNCHER_APP_NAME)
      if (!(await hasExpectedBundleIdentifier(candidate))) continue
      if (!(await isDirectoryWritable(dir))) {
        throw makeCodedError(
          "applications_not_writable",
          `Cannot remove Ditto Browser.app from ${dir}.`
        )
      }
      await fsp.rm(candidate, { recursive: true, force: true })
    }
    return status()
  }

  return { status, install, uninstall }
}
