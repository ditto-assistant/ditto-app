import { app, BrowserWindow, ipcMain } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

export const LOCAL_BROWSER_CHANNEL = "desktop:local-browser"
export const LOCAL_BROWSER_EVENT_CHANNEL = "desktop:local-browser-event"
export const LOCAL_BROWSER_IMPORT_PROGRESS_CHANNEL =
  "desktop:local-browser-import-progress"

export type BrowserWindowState = "normal" | "minimized" | "fullscreen"

export interface BrowserWindowBounds {
  left?: number
  top?: number
  width?: number
  height?: number
  windowState?: BrowserWindowState
}

export interface BrowserLaunchOptions {
  binaryPath?: string
  appMode?: boolean | string
  initialUrl?: string
  windowBounds?: BrowserWindowBounds
}

export interface BrowserWindowBoundsResult {
  windowId: number
  targetId: string
  bounds: BrowserWindowBounds
}

export interface BrowserRuntime {
  status(): unknown
  discoverBrowsers(): unknown
  launch(options?: BrowserLaunchOptions): Promise<unknown>
  ensureRunning(options?: BrowserLaunchOptions): Promise<unknown>
  relaunch(options?: BrowserLaunchOptions): Promise<unknown>
  getWindowBounds(targetId?: string): Promise<BrowserWindowBoundsResult>
  setWindowBounds(
    bounds: BrowserWindowBounds,
    targetId?: string
  ): Promise<BrowserWindowBoundsResult>
  setWindowState(
    state: BrowserWindowState,
    targetId?: string
  ): Promise<BrowserWindowBoundsResult>
  stopAutomation(
    reason?: string,
    opts?: { closeBrowser?: boolean }
  ): Promise<unknown>
  close(reason?: string): Promise<unknown>
  wipeProfile(): Promise<{ wiped: boolean; profileDir: string }>
  getProfileDir(): string
}

export interface LocalBrowserDriverLike {
  readonly enabled: boolean
  readonly localPolicy: unknown
  inspectTarget(toolName: string, args?: unknown): Promise<unknown>
  call(toolName: string, args?: unknown, context?: unknown): Promise<unknown>
  createLiveViewSource(): unknown
  stopAutomation(
    reason?: string,
    opts?: { closeBrowser?: boolean }
  ): Promise<void>
}

export interface BrowserProfileImporterLike {
  discoverProfiles(): unknown
  getImportStatus(): unknown
  importProfile(request: unknown): Promise<unknown>
  clearImportedData(): Promise<unknown>
  openExtensionInstallPage(extensionId: string): Promise<unknown>
  isExtensionInstalled(extensionId: string): boolean
}

interface RegisterLocalBrowserOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  getLocalPolicy: () => unknown
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
}

export interface LocalBrowserHandle {
  getRuntime(): BrowserRuntime
  getDriver(): LocalBrowserDriverLike
  stopAutomation(reason?: string): Promise<void>
  handleDeviceRevoked(): void
  close(): Promise<void>
}

const PENDING_WIPE_MARKER = "local-browser-wipe-pending"

/**
 * Registers the P4b local Chromium BrowserRuntime (System Chrome over
 * `--remote-debugging-pipe` in `~/Library/Application Support/Ditto/browser-profile`),
 * its `LocalBrowserDriver` for the P2b relay, window placement IPC for future
 * docked mode, and revocation profile-wipe enforcement.
 */
export function registerLocalBrowser(
  options: RegisterLocalBrowserOptions
): LocalBrowserHandle {
  let runtime: BrowserRuntime | undefined
  let driver: LocalBrowserDriverLike | undefined
  let importer: BrowserProfileImporterLike | undefined
  let activeImportOp: Promise<unknown> | null = null
  let revoking = false
  let closed = false

  const pendingWipePath = () =>
    join(app.getPath("userData"), PENDING_WIPE_MARKER)

  const emitStatus = (status: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(LOCAL_BROWSER_EVENT_CHANNEL, status)
      }
    }
  }

  const emitImportProgress = (progress: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(LOCAL_BROWSER_IMPORT_PROGRESS_CHANNEL, progress)
      }
    }
  }

  const runtimeModulePath = (name: string) =>
    app.isPackaged
      ? join(app.getAppPath(), `desktop/runtime/src/${name}`)
      : resolve(options.desktopMainDir, `../../desktop/runtime/src/${name}`)

  const ensureInstances = () => {
    if (!runtime) {
      const { SystemChromeCdpRuntime } = options.nativeRequire(
        runtimeModulePath("browser-runtime.cjs")
      ) as {
        SystemChromeCdpRuntime: new (
          opts: Record<string, unknown>
        ) => BrowserRuntime
      }
      runtime = new SystemChromeCdpRuntime({
        userDataDir: app.getPath("userData"),
        onChange: (next: unknown) => emitStatus(next),
        logError: options.logError,
      })
    }
    if (!driver) {
      const { LocalBrowserDriver } = options.nativeRequire(
        runtimeModulePath("local-browser-driver.cjs")
      ) as {
        LocalBrowserDriver: new (
          opts: Record<string, unknown>
        ) => LocalBrowserDriverLike
      }
      driver = new LocalBrowserDriver({
        runtime,
        localPolicy: options.getLocalPolicy(),
        logError: options.logError,
      })
    }
    if (!importer) {
      const { BrowserProfileImporter } = options.nativeRequire(
        runtimeModulePath("browser-importer.cjs")
      ) as {
        BrowserProfileImporter: new (
          opts: Record<string, unknown>
        ) => BrowserProfileImporterLike
      }
      importer = new BrowserProfileImporter({
        runtime,
        localPolicy: options.getLocalPolicy(),
        onProgress: (progress: unknown) => emitImportProgress(progress),
        logError: options.logError,
        isRevoked: () => revoking,
      })
    }
    return { runtime, driver, importer }
  }

  // If this Mac was revoked earlier (or crashed mid-wipe), complete profile wipe on boot.
  const runPendingWipeIfNeeded = () => {
    const marker = pendingWipePath()
    if (!existsSync(marker)) return
    revoking = true
    const { runtime: rt } = ensureInstances()
    const op = rt
      .wipeProfile()
      .then(() => {
        rmSync(marker, { force: true })
        revoking = false
      })
      .catch((error) => {
        options.logError("Pending revoked browser profile wipe failed", error)
      })
      .finally(() => {
        if (activeImportOp === op) activeImportOp = null
      })
    activeImportOp = op
  }

  if (app.isReady()) {
    runPendingWipeIfNeeded()
  } else {
    void app.whenReady().then(runPendingWipeIfNeeded)
  }

  const handleDeviceRevoked = () => {
    revoking = true
    try {
      mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 })
      writeFileSync(pendingWipePath(), `${new Date().toISOString()}\n`, {
        mode: 0o600,
      })
    } catch (error) {
      options.logError("Failed to record pending browser profile wipe", error)
    }
    let rt: BrowserRuntime
    let drv: LocalBrowserDriverLike
    try {
      const inst = ensureInstances()
      rt = inst.runtime
      drv = inst.driver
    } catch (error) {
      options.logError(
        "Failed to initialize browser runtime during device revoke",
        error
      )
      return
    }
    // Wait for any in-flight import/clear operation to settle before wiping the
    // profile so revocation cannot race active writes or leave recreated files.
    const waitForImport = activeImportOp
      ? activeImportOp.catch(() => {})
      : Promise.resolve()
    let stopPromise: Promise<void>
    try {
      stopPromise = drv.stopAutomation("device_revoked", { closeBrowser: true })
    } catch (error) {
      options.logError(
        "Synchronous browser stopAutomation failed during device revoke",
        error
      )
      stopPromise = Promise.resolve()
    }
    void Promise.allSettled([stopPromise, waitForImport])
      .then(() => rt.wipeProfile())
      .then(() => {
        try {
          rmSync(pendingWipePath(), { force: true })
        } catch {
          // Ignore marker cleanup errors.
        }
        // Wipe finished cleanly; allow future enrollment in this Electron session.
        revoking = false
      })
      .catch((error) => {
        options.logError("Browser profile wipe on device revoke failed", error)
      })
  }

  const sanitizeRendererLaunchOptions = (
    rt: BrowserRuntime,
    raw: unknown
  ):
    | { ok: true; value: BrowserLaunchOptions }
    | { ok: false; code: string; error: string } => {
    const input =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {}
    const opts: BrowserLaunchOptions = {}
    if (typeof input.binaryPath === "string" && input.binaryPath.trim()) {
      const requested = input.binaryPath.trim()
      const discovered = rt.discoverBrowsers() as {
        all?: { binaryPath?: string }[]
      }
      const candidates = Array.isArray(discovered?.all) ? discovered.all : []
      const verified = candidates.some((c) => c?.binaryPath === requested)
      if (!verified) {
        return {
          ok: false,
          code: "unverified_browser_binary",
          error:
            "Requested browser binary does not match any verified installed browser.",
        }
      }
      opts.binaryPath = requested
    }
    if (
      typeof input.appMode === "boolean" ||
      typeof input.appMode === "string"
    ) {
      opts.appMode = input.appMode
    }
    if (typeof input.initialUrl === "string") {
      opts.initialUrl = input.initialUrl
    }
    if (
      input.windowBounds &&
      typeof input.windowBounds === "object" &&
      !Array.isArray(input.windowBounds)
    ) {
      opts.windowBounds = input.windowBounds as BrowserWindowBounds
    }
    return { ok: true, value: opts }
  }

  ipcMain.handle(
    LOCAL_BROWSER_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closed || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        const { runtime: rt, driver: drv, importer: imp } = ensureInstances()
        switch (operation) {
          case "status": {
            const base = rt.status() as Record<string, unknown>
            const policy = options.getLocalPolicy() as {
              status?: () => { browserControlEnabled?: boolean }
            }
            return {
              ok: true,
              value: {
                ...base,
                browserControlEnabled:
                  policy?.status?.()?.browserControlEnabled === true,
              },
            }
          }
          case "set-enabled": {
            const policy = options.getLocalPolicy() as {
              setBrowserControlEnabled?: (enabled: boolean) => {
                browserControlEnabled?: boolean
              }
            }
            const nextEnabled = Boolean(args[0])
            const updated = policy?.setBrowserControlEnabled?.(nextEnabled)
            if (!nextEnabled) {
              await drv.stopAutomation("browser_disabled").catch(() => {})
            }
            const base = rt.status() as Record<string, unknown>
            const statusValue = {
              ...base,
              browserControlEnabled: updated?.browserControlEnabled === true,
            }
            emitStatus(statusValue)
            return { ok: true, value: statusValue }
          }
          case "discover":
            return { ok: true, value: rt.discoverBrowsers() }
          case "launch": {
            const sanitized = sanitizeRendererLaunchOptions(rt, args[0])
            if (!sanitized.ok) return sanitized
            return { ok: true, value: await rt.launch(sanitized.value) }
          }
          case "relaunch": {
            const sanitized = sanitizeRendererLaunchOptions(rt, args[0])
            if (!sanitized.ok) return sanitized
            return { ok: true, value: await rt.relaunch(sanitized.value) }
          }
          case "stop-automation": {
            const reason =
              typeof args[0] === "string" && args[0].trim()
                ? args[0].trim()
                : "manual"
            await drv.stopAutomation(reason)
            return { ok: true, value: rt.status() }
          }
          case "close":
            return { ok: true, value: await rt.close("user_closed") }
          case "wipe-profile": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "A revocation profile wipe is already in progress for this device.",
              }
            }
            if (activeImportOp) {
              return {
                ok: false,
                code: "import_in_progress",
                error:
                  "Wait for the active browser import to finish before wiping the profile.",
              }
            }
            const op = rt.wipeProfile()
            activeImportOp = op
            try {
              return { ok: true, value: await op }
            } finally {
              if (activeImportOp === op) activeImportOp = null
            }
          }
          case "get-window-bounds": {
            const targetId = typeof args[0] === "string" ? args[0] : undefined
            return { ok: true, value: await rt.getWindowBounds(targetId) }
          }
          case "set-window-bounds": {
            const bounds = args[0] as BrowserWindowBounds
            const targetId = typeof args[1] === "string" ? args[1] : undefined
            return {
              ok: true,
              value: await rt.setWindowBounds(bounds, targetId),
            }
          }
          case "set-window-state": {
            const state = args[0] as BrowserWindowState
            const targetId = typeof args[1] === "string" ? args[1] : undefined
            return {
              ok: true,
              value: await rt.setWindowState(state, targetId),
            }
          }
          case "import-discover":
            return { ok: true, value: imp.discoverProfiles() }
          case "import-status":
            return { ok: true, value: imp.getImportStatus() }
          case "import-run": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Browser import is unavailable while this device is being revoked.",
              }
            }
            if (activeImportOp) {
              return {
                ok: false,
                code: "import_in_progress",
                error: "A browser import is already in progress.",
              }
            }
            const raw =
              args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
                ? (args[0] as Record<string, unknown>)
                : {}
            const rawCats =
              raw.categories &&
              typeof raw.categories === "object" &&
              !Array.isArray(raw.categories)
                ? (raw.categories as Record<string, unknown>)
                : {}
            const sanitizedReq = {
              profileId: typeof raw.profileId === "string" ? raw.profileId : "",
              consentConfirmed: raw.consentConfirmed === true,
              categories: {
                cookies: rawCats.cookies === true,
                bookmarks: rawCats.bookmarks === true,
                history: rawCats.history === true,
                passwords: rawCats.passwords === true,
                extensions: rawCats.extensions === true,
              },
            }
            const op = imp.importProfile(sanitizedReq)
            activeImportOp = op
            try {
              return { ok: true, value: await op }
            } finally {
              if (activeImportOp === op) activeImportOp = null
            }
          }
          case "import-clear": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Clear imported data is unavailable while this device is being revoked.",
              }
            }
            if (activeImportOp) {
              return {
                ok: false,
                code: "import_in_progress",
                error:
                  "Wait for the active import to finish before clearing imported data.",
              }
            }
            const op = imp.clearImportedData()
            activeImportOp = op
            try {
              return { ok: true, value: await op }
            } finally {
              if (activeImportOp === op) activeImportOp = null
            }
          }
          case "import-open-extension": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot open extension install pages while this device is being revoked.",
              }
            }
            if (activeImportOp) {
              return {
                ok: false,
                code: "import_in_progress",
                error:
                  "Wait for the active browser import to finish before opening extension install pages.",
              }
            }
            const extId = typeof args[0] === "string" ? args[0].trim() : ""
            const op = imp.openExtensionInstallPage(extId)
            activeImportOp = op
            try {
              return { ok: true, value: await op }
            } finally {
              if (activeImportOp === op) activeImportOp = null
            }
          }
          default:
            return { ok: false, code: "invalid-operation" }
        }
      } catch (error) {
        options.logError("Local browser operation failed", error)
        return {
          ok: false,
          code:
            error && typeof error === "object" && "code" in error
              ? String((error as { code: unknown }).code)
              : "local-browser-failed",
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
  )

  let closePromise: Promise<void> | null = null
  let allowQuit = false
  let quitDrainScheduled = false
  let willQuit = false

  app.on("will-quit", () => {
    willQuit = true
  })

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closed = true
    const currentDriver = driver
    const currentRuntime = runtime
    closePromise = (async () => {
      if (currentDriver) {
        await Promise.race([
          currentDriver.stopAutomation("app_quit").catch(() => {}),
          new Promise<void>((resolveTimer) => {
            const t = setTimeout(resolveTimer, 2_000)
            t.unref?.()
          }),
        ])
      }
      if (currentRuntime) {
        await currentRuntime.close("app_quit").catch(() => {})
      }
    })()
    return closePromise
  }

  app.on("before-quit", (event) => {
    if (allowQuit || (!driver && !runtime)) return
    event.preventDefault()
    if (quitDrainScheduled) return
    quitDrainScheduled = true
    void Promise.race([
      close(),
      new Promise<void>((resolveTimer) => {
        const t = setTimeout(resolveTimer, 5_000)
        t.unref?.()
      }),
    ]).finally(() => {
      allowQuit = true
      app.quit()
      // If another before-quit listener cancelled app.quit(), restore IPC and
      // reset closed instances so subsequent operations and quits work cleanly.
      const timer = setTimeout(() => {
        if (willQuit) return
        closed = false
        closePromise = null
        allowQuit = false
        quitDrainScheduled = false
        driver = undefined
        runtime = undefined
        // Always rebuild importer alongside runtime; activeImportOp already
        // guards concurrency in this closure and retains the in-flight instance.
        importer = undefined
      }, 0)
      timer.unref?.()
    })
  })

  return {
    getRuntime: () => ensureInstances().runtime,
    getDriver: () => ensureInstances().driver,
    stopAutomation: async (reason = "stopped") => {
      if (driver) {
        await driver.stopAutomation(reason)
      } else if (runtime) {
        await runtime.stopAutomation(reason)
      }
    },
    handleDeviceRevoked,
    close,
  }
}
