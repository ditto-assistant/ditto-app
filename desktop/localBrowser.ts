import { installInteractivePicker } from "./identity/browserPasskeys"
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  screen,
  session,
  shell,
  systemPreferences,
  WebContentsView,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { type ChatHost, sizeBrowserChat } from "./browserChat"
import {
  BROWSER_LAUNCHER_EXECUTABLE,
  type BrowserLauncherHandoffResult,
  createBrowserLauncherCoordinator,
  createBrowserLauncherInstaller,
  createBundledLauncherPidActivator,
  openOrFocusLocalBrowser,
  resolveBundledBrowserLauncherPath,
} from "./browserLauncher"

export const LOCAL_BROWSER_CHANNEL = "desktop:local-browser"
export const LOCAL_BROWSER_EVENT_CHANNEL = "desktop:local-browser-event"
export const LOCAL_BROWSER_IMPORT_PROGRESS_CHANNEL =
  "desktop:local-browser-import-progress"
export const LOCAL_BROWSER_COMPANION_EVENT_CHANNEL =
  "desktop:local-browser-companion-event"
export const LOCAL_BROWSER_DOCK_EVENT_CHANNEL =
  "desktop:local-browser-dock-event"
export const LOCAL_BROWSER_SETTINGS_EVENT_CHANNEL =
  "desktop:local-browser-settings-event"
export const FULL_DISK_ACCESS_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
export const FILES_AND_FOLDERS_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"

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
  isRunning?(): boolean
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
  sendCdp?(
    method: string,
    params?: Record<string, unknown>,
    opts?: { sessionId?: string; timeoutMs?: number }
  ): Promise<unknown>
}

export interface LocalBrowserDriverLike {
  isHumanControlActive?(): boolean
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

export interface BrowserCompanionBridgeLike {
  status(): unknown
  registerNativeHost(extensionIdOverride?: string): Promise<unknown>
  unregisterNativeHost(opts?: {
    clearCustomExtensionId?: boolean
  }): Promise<unknown>
  startIfRegistered(): Promise<unknown>
  openInstallPage(extensionIdOverride?: string): Promise<unknown>
  handleTakeOver(params?: { reason?: string }): Promise<unknown>
  handleHandBack(params?: { note?: string }): Promise<unknown>
  handleStop(params?: { reason?: string }): Promise<unknown>
  updateDriverActivity(activity: {
    driving?: boolean
    activeTabIndices?: number[]
    taskLabel?: string
  }): void
  updateControlState(nextState: "agent" | "human" | "paused"): void
  updateRelayStatus(status: { connected?: boolean; computerId?: string }): void
  updateLocalPolicyState(): void
  updateRuntimeStatus(): void
  close(): Promise<void>
}

export interface DockControllerLike {
  getPreference(): { dockEnabled: boolean }
  setDockEnabled(enabled: boolean): Promise<unknown>
  status(): { docked?: boolean; dockEnabled?: boolean; [key: string]: unknown }
  attachHostWindow(hostWindow: BrowserWindow, screenAdapter: unknown): void
  handleRuntimeStatusChange(rtStatus: unknown): void
  handleSpaceChange(): void
  setInputFocusSuppressed(suppressed: boolean): void
  updateContentRect(rect: {
    x: number
    y: number
    width: number
    height: number
    zoomFactor?: number
  }): unknown
  dock(options?: {
    initialUrl?: string
    contentRect?: {
      x: number
      y: number
      width: number
      height: number
      zoomFactor?: number
    }
    binaryPath?: string
  }): Promise<unknown>
  undock(options?: { persistPreference?: boolean }): Promise<unknown>
  closeDocked(): Promise<unknown>
  refreshTabs(): Promise<unknown>
  newTab(url?: string): Promise<unknown>
  activateTab(targetId: string): Promise<unknown>
  closeTab(targetId?: string): Promise<unknown>
  navigate(url: string, targetId?: string): Promise<unknown>
  goBack(targetId?: string): Promise<unknown>
  goForward(targetId?: string): Promise<unknown>
  reload(targetId?: string): Promise<unknown>
  dispose(): void
}

export type LocalBrowserEngineKind = "system-chrome" | "ditto-electron"

export function resolveLocalBrowserEngine(
  explicit?: string,
  env: NodeJS.ProcessEnv = process.env
): LocalBrowserEngineKind {
  const raw = (explicit ?? env.DITTO_BROWSER_ENGINE ?? "").trim().toLowerCase()
  if (raw === "ditto-electron" || raw === "electron" || raw === "ditto") {
    return "ditto-electron"
  }
  if (!raw || raw === "system-chrome") {
    return "system-chrome"
  }
  throw new Error(
    `Unknown browser engine "${raw}". Expected "system-chrome" or "ditto-electron".`
  )
}

function describeSitePermission(permission: string, kinds: string[]): string {
  switch (permission) {
    case "geolocation":
      return "use your location"
    case "notifications":
      return "send you notifications"
    case "clipboard-read":
      return "read your clipboard"
    default:
      if (kinds.length === 1 && kinds[0] === "audio") {
        return "use your microphone"
      }
      if (kinds.length === 1 && kinds[0] === "video") return "use your camera"
      return "use your camera and microphone"
  }
}

interface RegisterLocalBrowserOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  getLocalPolicy: () => unknown
  browserEngine?: LocalBrowserEngineKind
  onControlAction?: (
    action: "take-over" | "hand-back" | "resume",
    params?: { reason?: string; note?: string }
  ) => Promise<unknown>
  onLocalStop?: (reason: string) => Promise<unknown>
  onActivity?: (activity: {
    driving?: boolean
    activeTabIndices?: number[]
    taskLabel?: string
  }) => void
  onAutonomousSocialOriginsChange?: (origins: string[]) => void
  /** Called after the person turns browser control on or off on this Mac. */
  onBrowserControlChange?: () => void
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  waitForWidevineReady?: () => Promise<void>
  openExternal?: (url: string) => Promise<void>
  logError: (message: string, error?: unknown) => void
}

export interface BrowserSettingsStoreLike {
  getSettings(): Record<string, unknown>
  updateSettings(patch: Record<string, unknown>): Record<string, unknown>
  upsertSitePermission(rule: Record<string, unknown>): Record<string, unknown>
  removeSitePermission(pattern: string): Record<string, unknown>
  resolveSitePermissions(urlOrOrigin: string): Record<string, unknown>
  checkPermission(urlOrOrigin: string, capability: string): string
  getAutonomousSocialOrigins(): string[]
  clearDownloadHistory(): Record<string, unknown>
  clearBrowsingHistory(): Record<string, unknown>
  recordDownload?(item: Record<string, unknown>): Record<string, unknown>
  onChange(listener: (next: Record<string, unknown>) => void): () => void
}

export interface BrowserDownloadStagerLike {
  stageBuffer(opts: Record<string, unknown>): Promise<Record<string, unknown>>
  stageFromLocalFile(
    opts: Record<string, unknown>
  ): Promise<Record<string, unknown>>
  listStaged(): Record<string, unknown>[]
  resolveStagedPath(stagedId: string): string | null
  removeStaged(stagedId: string): Promise<boolean>
  pruneExpired(nowMs?: number): Promise<number>
  clearAll(): Promise<void>
}

export interface LocalBrowserHandle {
  chatHost(): ChatHost | undefined
  getRuntime(): BrowserRuntime
  getDriver(): LocalBrowserDriverLike
  getDownloadStager(): BrowserDownloadStagerLike
  createCodeModeClient(opts?: Record<string, unknown>): Record<string, unknown>
  getSettings(): Record<string, unknown>
  getAutonomousSocialOrigins(): string[]
  stopAutomation(reason?: string): Promise<void>
  syncCompanionControlState(state: "agent" | "human" | "paused"): void
  syncCompanionRelayStatus(status: {
    connected: boolean
    computerId: string
  }): void
  syncCompanionPolicyState(): void
  handleOpenBrowserUrl(rawUrl: string): Promise<BrowserLauncherHandoffResult>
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
  let companion: BrowserCompanionBridgeLike | undefined
  let dock: DockControllerLike | undefined
  let settingsStore: BrowserSettingsStoreLike | undefined
  let downloadStager: BrowserDownloadStagerLike | undefined
  let spaceSubscriptionId: number | null = null
  let lastControlState: "agent" | "human" | "paused" | null = null
  let lastRelayStatus: { connected: boolean; computerId: string } | null = null
  let activeImportOp: Promise<unknown> | null = null
  const activeDockOps = new Set<Promise<unknown>>()
  let activeLauncherOp: Promise<unknown> | null = null
  let activeEngineKind: LocalBrowserEngineKind | null = null
  let engineSwapOp: Promise<void> | null = null
  let revoking = false
  let closed = false
  let automationDriving = false

  const trackDockOp = <T>(promise: Promise<T>): Promise<T> => {
    activeDockOps.add(promise)
    void promise.then(
      () => activeDockOps.delete(promise),
      () => activeDockOps.delete(promise)
    )
    return promise
  }

  const getBundledLauncherPath = () =>
    resolveBundledBrowserLauncherPath({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      desktopMainDir: options.desktopMainDir,
    })

  const activateBrowserPid = createBundledLauncherPidActivator({
    getBundledAppPath: getBundledLauncherPath,
  })

  const launcherInstaller = createBrowserLauncherInstaller({
    getBundledAppPath: getBundledLauncherPath,
  })

  const launcherCoordinator = createBrowserLauncherCoordinator({
    openOrFocus: () => {
      const rt = ensureInstances().runtime
      const op = openOrFocusLocalBrowser(rt, {
        activatePid: activateBrowserPid,
        logError: options.logError,
      })
        .then(async (status) => {
          if (revoking || closed) {
            await rt
              .close(revoking ? "device_revoked" : "app_quit")
              .catch(() => {})
            const err = new Error(
              revoking
                ? "Local browser launch aborted because this device was revoked."
                : "Local browser launch aborted because Ditto Desktop is closing."
            ) as Error & { code?: string }
            err.code = revoking ? "device_revoked" : "closed"
            throw err
          }
          return status
        })
        .finally(() => {
          if (activeLauncherOp === op) activeLauncherOp = null
        })
      activeLauncherOp = op
      return op
    },
    isClosed: () => closed,
    isRevoking: () => revoking,
    logError: options.logError,
  })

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

  const emitCompanionStatus = (status: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(LOCAL_BROWSER_COMPANION_EVENT_CHANNEL, status)
      }
    }
  }

  const emitDockStatus = (status: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(LOCAL_BROWSER_DOCK_EVENT_CHANNEL, status)
      }
    }
  }

  const emitSettings = (settings: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(LOCAL_BROWSER_SETTINGS_EVENT_CHANNEL, settings)
      }
    }
  }

  const unsubscribeSpaceChanges = () => {
    if (
      spaceSubscriptionId !== null &&
      process.platform === "darwin" &&
      typeof systemPreferences?.unsubscribeWorkspaceNotification === "function"
    ) {
      try {
        systemPreferences.unsubscribeWorkspaceNotification(spaceSubscriptionId)
      } catch {
        // Ignore teardown failures.
      }
    }
    spaceSubscriptionId = null
  }

  const attachHostWindowFromEvent = (
    event: IpcMainInvokeEvent,
    dockCtrl: DockControllerLike
  ) => {
    const senderWin = BrowserWindow.fromWebContents(event.sender)
    const targetWin =
      senderWin && !senderWin.isDestroyed()
        ? senderWin
        : BrowserWindow.getAllWindows().find(
            (w) => !w.isDestroyed() && options.isAppContents(w.webContents)
          )
    if (targetWin && !targetWin.isDestroyed()) {
      dockCtrl.attachHostWindow(targetWin, screen)
    }
  }

  const runtimeModulePath = (name: string) =>
    app.isPackaged
      ? join(app.getAppPath(), `desktop/runtime/src/${name}`)
      : resolve(options.desktopMainDir, `../../desktop/runtime/src/${name}`)

  const ensureSettingsStore = (): BrowserSettingsStoreLike => {
    if (!settingsStore) {
      const { BrowserSettingsStore } = options.nativeRequire(
        runtimeModulePath("browser-settings-store.cjs")
      ) as {
        BrowserSettingsStore: new (
          opts: Record<string, unknown>
        ) => BrowserSettingsStoreLike
      }
      settingsStore = new BrowserSettingsStore({
        dataDir: app.getPath("userData"),
      })
      let lastSocialOriginsKey = settingsStore
        .getAutonomousSocialOrigins()
        .join(",")
      settingsStore.onChange((next) => {
        emitSettings(next)
        const nextSocialOrigins = settingsStore
          ? settingsStore.getAutonomousSocialOrigins()
          : []
        const nextSocialOriginsKey = nextSocialOrigins.join(",")
        if (nextSocialOriginsKey !== lastSocialOriginsKey) {
          lastSocialOriginsKey = nextSocialOriginsKey
          options.onAutonomousSocialOriginsChange?.(nextSocialOrigins)
        }
        const rtWithUpdates = runtime as
          | (BrowserRuntime & {
              setDeveloperFullCdp?: (enabled: boolean) => void
              setDownloadsDir?: (dir: string) => Promise<string>
              refreshChromeState?: () => void
            })
          | undefined
        if (typeof rtWithUpdates?.setDeveloperFullCdp === "function") {
          rtWithUpdates.setDeveloperFullCdp(Boolean(next.developerFullCdp))
        }
        if (typeof rtWithUpdates?.refreshChromeState === "function") {
          rtWithUpdates.refreshChromeState()
        }
        if (
          typeof rtWithUpdates?.setDownloadsDir === "function" &&
          typeof next.downloadLocation === "string"
        ) {
          void rtWithUpdates
            .setDownloadsDir(next.downloadLocation)
            .catch((err) => {
              options.logError(
                "Failed to update browser downloads directory",
                err
              )
            })
        }
      })
    }
    return settingsStore
  }

  const ensureDownloadStager = (): BrowserDownloadStagerLike => {
    if (!downloadStager) {
      const { BrowserDownloadStager } = options.nativeRequire(
        runtimeModulePath("browser-download-staging.cjs")
      ) as {
        BrowserDownloadStager: new (
          opts: Record<string, unknown>
        ) => BrowserDownloadStagerLike
      }
      downloadStager = new BrowserDownloadStager({
        stagingRoot: join(app.getPath("userData"), "ditto-browser-staging"),
      })
    }
    return downloadStager
  }

  const clearStagedDownloadsBestEffort = async (): Promise<void> => {
    try {
      await ensureDownloadStager().clearAll()
    } catch (error) {
      options.logError("Failed to clear staged browser downloads", error)
    }
  }

  const resolveActiveEngine = (): LocalBrowserEngineKind => {
    if (options.browserEngine || process.env.DITTO_BROWSER_ENGINE) {
      return resolveLocalBrowserEngine(options.browserEngine)
    }
    const persisted = ensureSettingsStore().getSettings().engine
    if (persisted === "ditto-electron" || persisted === "system-chrome") {
      return persisted
    }
    return "system-chrome"
  }

  const ensureInstances = () => {
    const store = ensureSettingsStore()
    const selectedEngine = resolveActiveEngine()
    if (!runtime) {
      activeEngineKind = selectedEngine
      const currentSettings = store.getSettings()
      const commonOpts = {
        userDataDir: app.getPath("userData"),
        onChange: (next: unknown) => {
          emitStatus(next)
          companion?.updateRuntimeStatus()
          dock?.handleRuntimeStatusChange(next)
        },
        logError: options.logError,
      }
      if (selectedEngine === "ditto-electron") {
        const { ElectronBrowserRuntime } = options.nativeRequire(
          runtimeModulePath("electron-browser-runtime.cjs")
        ) as {
          ElectronBrowserRuntime: new (
            opts: Record<string, unknown>
          ) => BrowserRuntime
        }
        runtime = new ElectronBrowserRuntime({
          installManualPasskeys: installInteractivePicker,
          ...commonOpts,
          downloadsDir:
            typeof currentSettings.downloadLocation === "string" &&
            currentSettings.downloadLocation.trim()
              ? currentSettings.downloadLocation.trim()
              : "",
          browserSettings: store,
          confirmDownload: async (req: { url?: string; filename?: string }) => {
            if (revoking || closed) return false
            const filename =
              typeof req?.filename === "string" && req.filename.trim()
                ? req.filename.trim()
                : "file"
            let originLabel = "this website"
            if (typeof req?.url === "string" && req.url.trim()) {
              try {
                const { origin } = new URL(req.url.trim())
                if (origin !== "null") originLabel = origin
              } catch {
                originLabel = "this website"
              }
            }
            const result = await dialog.showMessageBox({
              type: "question",
              buttons: ["Cancel", "Allow download"],
              defaultId: 0,
              cancelId: 0,
              title: "Allow browser download?",
              message: `Allow ${originLabel} to download "${filename}"?`,
            })
            if (revoking || closed) return false
            return result.response === 1
          },
          isAutomationDriving: () => automationDriving,
          waitForWidevineReady: options.waitForWidevineReady,
          confirmExtensionInstall: async (details?: {
            id?: string
            localizedName?: string
          }) => {
            if (revoking || closed || automationDriving) return false
            const extLabel =
              typeof details?.localizedName === "string" &&
              details.localizedName.trim()
                ? details.localizedName.trim()
                : typeof details?.id === "string" && details.id.trim()
                  ? details.id.trim()
                  : "this Chrome Web Store extension"
            const result = await dialog.showMessageBox({
              type: "question",
              buttons: ["Cancel", "Install extension"],
              defaultId: 0,
              cancelId: 0,
              title: "Install browser extension?",
              message: `Install "${extLabel}" in Ditto Browser?`,
              detail:
                "Extensions run inside Ditto Browser's isolated profile and can read pages you visit.",
            })
            if (revoking || closed || automationDriving) return false
            return result.response === 1
          },
          confirmSitePermission: async (req: {
            origin: string
            permission: string
            kinds: string[]
          }) => {
            if (revoking || closed) return false
            const result = await dialog.showMessageBox({
              type: "question",
              buttons: ["Don't allow", "Allow"],
              defaultId: 0,
              cancelId: 0,
              title: "Allow site access?",
              message: `Allow ${req.origin} to ${describeSitePermission(req.permission, req.kinds)}?`,
              detail: "Ditto remembers your answer until it restarts.",
            })
            if (revoking || closed) return false
            return result.response === 1
          },
          onDownloadComplete: (record: Record<string, unknown>) => {
            if (record?.state !== "completed") return
            const savedPath =
              typeof record.path === "string" && record.path.trim()
                ? record.path.trim()
                : typeof record.savePath === "string"
                  ? record.savePath.trim()
                  : ""
            store.recordDownload?.({
              ...record,
              path: savedPath,
            })
          },
          developerFullCdp: Boolean(currentSettings.developerFullCdp),
          electronModules: {
            app,
            BrowserWindow,
            WebContentsView,
            dialog,
            ipcMain,
            session,
          },
        })
      } else {
        const { SystemChromeCdpRuntime } = options.nativeRequire(
          runtimeModulePath("browser-runtime.cjs")
        ) as {
          SystemChromeCdpRuntime: new (
            opts: Record<string, unknown>
          ) => BrowserRuntime
        }
        runtime = new SystemChromeCdpRuntime(commonOpts)
      }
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
        browserSettings: store,
        onActivity: (activity: {
          driving?: boolean
          activeTabIndices?: number[]
          taskLabel?: string
        }) => {
          automationDriving = Boolean(activity?.driving)
          companion?.updateDriverActivity(activity)
          options.onActivity?.(activity)
        },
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
    if (!companion) {
      const { BrowserCompanionBridge } = options.nativeRequire(
        runtimeModulePath("browser-companion-bridge.cjs")
      ) as {
        BrowserCompanionBridge: new (
          opts: Record<string, unknown>
        ) => BrowserCompanionBridgeLike
      }
      companion = new BrowserCompanionBridge({
        runtime,
        importer,
        driver,
        localPolicy: options.getLocalPolicy(),
        userDataDir: app.getPath("userData"),
        onControlAction: options.onControlAction,
        onLocalStop: options.onLocalStop,
        onChange: (next: unknown) => emitCompanionStatus(next),
        logError: options.logError,
        isRevoked: () => revoking,
      })
      if (lastControlState) {
        companion.updateControlState(lastControlState)
      }
      if (lastRelayStatus) {
        companion.updateRelayStatus(lastRelayStatus)
      }
    }
    if (!dock && !revoking) {
      const { DockController } = options.nativeRequire(
        runtimeModulePath("browser-dock-controller.cjs")
      ) as {
        DockController: new (
          opts: Record<string, unknown>
        ) => DockControllerLike
      }
      dock = new DockController({
        runtime,
        userDataDir: app.getPath("userData"),
        platform: process.platform,
        onChange: (next: unknown) => emitDockStatus(next),
        logError: options.logError,
      })
      if (
        spaceSubscriptionId === null &&
        process.platform === "darwin" &&
        typeof systemPreferences?.subscribeWorkspaceNotification === "function"
      ) {
        try {
          spaceSubscriptionId =
            systemPreferences.subscribeWorkspaceNotification(
              "NSWorkspaceActiveSpaceDidChangeNotification",
              () => {
                dock?.handleSpaceChange()
              }
            )
        } catch {
          spaceSubscriptionId = null
        }
      }
    }
    return { runtime, driver, importer, companion, dock }
  }

  const swapEngineRuntimeIfNeeded = async (event?: IpcMainInvokeEvent) => {
    if (revoking || closed) return
    const desiredEngine = resolveActiveEngine()
    if (!runtime || activeEngineKind === desiredEngine) return
    if (engineSwapOp) {
      await engineSwapOp
      if (
        revoking ||
        closed ||
        !runtime ||
        activeEngineKind === resolveActiveEngine()
      ) {
        return
      }
    }
    const runSwap = (async () => {
      const prevRuntime = runtime
      const prevDriver = driver
      const prevCompanion = companion
      const prevDock = dock
      const prevStatus = prevRuntime?.status() as
        | { running?: boolean }
        | undefined
      const wasRunning =
        typeof prevRuntime?.isRunning === "function"
          ? prevRuntime.isRunning()
          : prevStatus?.running === true
      const prevDockSnap = prevDock?.status()
      const wasDocked = prevDockSnap?.docked === true
      const prevDockRect =
        (prevDockSnap?.contentRect as
          | {
              x: number
              y: number
              width: number
              height: number
              zoomFactor?: number
            }
          | null
          | undefined) ?? null

      unsubscribeSpaceChanges()
      prevDock?.dispose()
      dock = undefined
      companion = undefined
      importer = undefined
      driver = undefined
      runtime = undefined
      activeEngineKind = null

      if (prevCompanion) {
        await prevCompanion.close().catch(() => {})
      }
      if (prevDriver) {
        await prevDriver
          .stopAutomation("engine_switched", { closeBrowser: true })
          .catch(() => {})
      }
      if (prevRuntime) {
        await prevRuntime.close("engine_switched").catch(() => {})
      }
      if (revoking || closed) return

      const nextInst = ensureInstances()
      emitStatus(nextInst.runtime.status())
      emitDockStatus(nextInst.dock?.status() ?? inactiveDockStatus())

      if (wasRunning && !revoking && !closed) {
        if (wasDocked && nextInst.dock && prevDockRect) {
          if (event) {
            attachHostWindowFromEvent(event, nextInst.dock)
          } else {
            const targetWin = BrowserWindow.getAllWindows().find(
              (w) => !w.isDestroyed() && options.isAppContents(w.webContents)
            )
            if (targetWin && !targetWin.isDestroyed()) {
              nextInst.dock.attachHostWindow(targetWin, screen)
            }
          }
          await trackDockOp(
            nextInst.dock.dock({ contentRect: prevDockRect })
          ).catch((err) => {
            options.logError(
              "Failed to re-dock browser after switching engine",
              err
            )
          })
        } else {
          await nextInst.runtime.launch({}).catch((err) => {
            options.logError(
              "Failed to relaunch browser after switching engine",
              err
            )
          })
        }
      }
    })()
    engineSwapOp = runSwap
    try {
      await runSwap
    } finally {
      if (engineSwapOp === runSwap) {
        engineSwapOp = null
      }
    }
  }

  const inactiveDockStatus = () => ({
    dockEnabled: false,
    mode: "idle",
    docked: false,
    chromeWindowId: null,
    contentRect: null,
    lastAppliedBounds: null,
    hostMinimized: false,
    hostFullScreen: false,
    hostFocused: false,
    displayId: null,
    scaleFactor: 1,
    platform: process.platform,
    tabs: [],
    activeTargetId: "",
    canGoBack: false,
    canGoForward: false,
    userClosedAt: null,
    error: "",
  })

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

  const bootCompanionIfRegistered = () => {
    if (closed || revoking) return
    try {
      const { companion: comp } = ensureInstances()
      void comp.startIfRegistered().catch((error) => {
        options.logError("Companion native bridge startup failed", error)
      })
    } catch (error) {
      options.logError("Companion native bridge initialization failed", error)
    }
  }

  if (app.isReady()) {
    runPendingWipeIfNeeded()
    bootCompanionIfRegistered()
  } else {
    void app.whenReady().then(() => {
      runPendingWipeIfNeeded()
      bootCompanionIfRegistered()
    })
  }

  const handleDeviceRevoked = () => {
    revoking = true
    automationDriving = false
    options.onActivity?.({ driving: false })
    launcherCoordinator.clearPending()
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
    let comp: BrowserCompanionBridgeLike
    try {
      const inst = ensureInstances()
      rt = inst.runtime
      drv = inst.driver
      comp = inst.companion
    } catch (error) {
      options.logError(
        "Failed to initialize browser runtime during device revoke",
        error
      )
      return
    }
    unsubscribeSpaceChanges()
    dock?.dispose()
    dock = undefined
    // Wait for any in-flight import/clear/dock/launcher operation to settle
    // before wiping the profile so revocation cannot race active writes or
    // leave Chrome running against the revoked profile.
    const waitForImport = activeImportOp
      ? activeImportOp.catch(() => {})
      : Promise.resolve()
    const waitForEngineSwap = engineSwapOp
      ? engineSwapOp.catch(() => {})
      : Promise.resolve()
    const waitForDock = Promise.allSettled(Array.from(activeDockOps))
    const waitForLauncher = activeLauncherOp
      ? activeLauncherOp.catch(() => {})
      : Promise.resolve()
    const unregisterCompanion = comp
      .unregisterNativeHost({ clearCustomExtensionId: true })
      .catch(() => {})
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
    void Promise.allSettled([
      stopPromise,
      waitForImport,
      waitForEngineSwap,
      waitForDock,
      waitForLauncher,
      unregisterCompanion,
    ])
      .then(async () => {
        await rt.close("device_revoked")
        await clearStagedDownloadsBestEffort()
        return rt.wipeProfile()
      })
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
      if (
        revoking &&
        typeof operation === "string" &&
        (operation === "close" ||
          (operation.startsWith("dock-") && operation !== "dock-status"))
      ) {
        return {
          ok: false,
          code: "device_revoked",
          error:
            "Cannot use the docked browser while this device is being revoked.",
        }
      }
      if (operation === "set-available") {
        const flushed = await launcherCoordinator.setAvailable(Boolean(args[0]))
        if (flushed && !flushed.ok) {
          options.logError(
            `Deferred Ditto Browser launch handoff did not complete (${flushed.code})`,
            flushed.error
          )
        }
        return { ok: true, value: launcherCoordinator.isAvailable() }
      }
      if (operation === "launcher-status") {
        if (!launcherCoordinator.isAvailable()) {
          return {
            ok: false,
            code: "feature_disabled",
            error: "Local browser launcher is behind the local_computers flag.",
          }
        }
        try {
          return { ok: true, value: await launcherInstaller.status() }
        } catch (error) {
          options.logError("Ditto Browser launcher status check failed", error)
          return {
            ok: false,
            code:
              error && typeof error === "object" && "code" in error
                ? String((error as { code: unknown }).code)
                : "launcher-status-failed",
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }
      if (
        operation === "launcher-install" ||
        operation === "launcher-uninstall"
      ) {
        if (!launcherCoordinator.isAvailable()) {
          return {
            ok: false,
            code: "feature_disabled",
            error: "Local browser launcher is behind the local_computers flag.",
          }
        }
        if (revoking) {
          return {
            ok: false,
            code: "device_revoked",
            error:
              "Ditto Browser.app cannot be modified while this device is being revoked.",
          }
        }
        try {
          const value =
            operation === "launcher-install"
              ? await launcherInstaller.install()
              : await launcherInstaller.uninstall()
          return { ok: true, value }
        } catch (error) {
          options.logError("Ditto Browser launcher action failed", error)
          return {
            ok: false,
            code:
              error && typeof error === "object" && "code" in error
                ? String((error as { code: unknown }).code)
                : "launcher-action-failed",
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }
      try {
        const {
          runtime: rt,
          driver: drv,
          importer: imp,
          companion: comp,
          dock: dk,
        } = ensureInstances()
        switch (operation) {
          case "status": {
            const base = rt.status() as Record<string, unknown>
            const policy = options.getLocalPolicy() as {
              status?: () => { browserControlEnabled?: boolean }
            }
            const dockSnap = dk ? dk.status() : inactiveDockStatus()
            return {
              ok: true,
              value: {
                ...base,
                engine: activeEngineKind ?? resolveActiveEngine(),
                browserControlEnabled:
                  policy?.status?.()?.browserControlEnabled === true,
                dockEnabled: dk ? dk.getPreference().dockEnabled : false,
                docked: dockSnap.docked === true,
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
            comp.updateLocalPolicyState()
            options.onBrowserControlChange?.()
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
          case "close": {
            const dockMode = dk?.status().mode
            if (dk && (dockMode === "docked" || dockMode === "docking")) {
              await Promise.allSettled(Array.from(activeDockOps))
              const settledMode = dk.status().mode
              if (settledMode === "docked" || settledMode === "docking") {
                await trackDockOp(dk.closeDocked())
              } else if (
                (rt.status() as { running?: boolean } | null)?.running
              ) {
                await rt.close("user_closed")
              }
              return { ok: true, value: rt.status() }
            }
            return { ok: true, value: await rt.close("user_closed") }
          }
          case "wipe-profile": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "A revocation profile wipe is already in progress for this device.",
              }
            }
            if (activeImportOp || activeDockOps.size > 0) {
              return {
                ok: false,
                code: "import_in_progress",
                error:
                  "Wait for the active browser operation to finish before wiping the profile.",
              }
            }
            const op = (async () => {
              await clearStagedDownloadsBestEffort()
              return rt.wipeProfile()
            })()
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
          case "dock-status": {
            if (!dk) {
              return { ok: true, value: inactiveDockStatus() }
            }
            attachHostWindowFromEvent(event, dk)
            return { ok: true, value: dk.status() }
          }
          case "dock-set-enabled": {
            if (revoking || !dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change the docked browser setting while this device is being revoked.",
              }
            }
            attachHostWindowFromEvent(event, dk)
            return {
              ok: true,
              value: await trackDockOp(dk.setDockEnabled(Boolean(args[0]))),
            }
          }
          case "dock-open": {
            if (revoking || !dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot open the docked browser while this device is being revoked.",
              }
            }
            attachHostWindowFromEvent(event, dk)
            const raw =
              args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
                ? (args[0] as Record<string, unknown>)
                : {}
            const sanitizedBinary = raw.binaryPath
              ? sanitizeRendererLaunchOptions(rt, {
                  binaryPath: raw.binaryPath,
                })
              : ({ ok: true, value: {} as BrowserLaunchOptions } as const)
            if (!sanitizedBinary.ok) return sanitizedBinary
            const rawRect =
              raw.contentRect &&
              typeof raw.contentRect === "object" &&
              !Array.isArray(raw.contentRect)
                ? (raw.contentRect as Record<string, unknown>)
                : null
            const contentRect =
              rawRect &&
              typeof rawRect.x === "number" &&
              typeof rawRect.y === "number" &&
              typeof rawRect.width === "number" &&
              typeof rawRect.height === "number"
                ? {
                    x: rawRect.x,
                    y: rawRect.y,
                    width: rawRect.width,
                    height: rawRect.height,
                    ...(typeof rawRect.zoomFactor === "number"
                      ? { zoomFactor: rawRect.zoomFactor }
                      : {}),
                  }
                : undefined
            return {
              ok: true,
              value: await trackDockOp(
                dk.dock({
                  initialUrl:
                    typeof raw.initialUrl === "string" ? raw.initialUrl : "",
                  contentRect,
                  binaryPath: sanitizedBinary.value.binaryPath,
                })
              ),
            }
          }
          case "dock-undock": {
            if (revoking || !dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change the docked browser while this device is being revoked.",
              }
            }
            attachHostWindowFromEvent(event, dk)
            const raw =
              args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
                ? (args[0] as Record<string, unknown>)
                : {}
            return {
              ok: true,
              value: await trackDockOp(
                dk.undock({
                  persistPreference: raw.persistPreference === true,
                })
              ),
            }
          }
          case "dock-close": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            return { ok: true, value: await trackDockOp(dk.closeDocked()) }
          }
          case "dock-chat-size": {
            const parent = BrowserWindow.fromWebContents(event.sender)
            return {
              ok: Boolean(
                parent &&
                dk?.status().docked &&
                sizeBrowserChat(parent, args[0] === true)
              ),
            }
          }
          case "dock-set-rect": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            attachHostWindowFromEvent(event, dk)
            const raw =
              args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
                ? (args[0] as Record<string, unknown>)
                : {}
            return {
              ok: true,
              value: dk.updateContentRect({
                x: Number(raw.x),
                y: Number(raw.y),
                width: Number(raw.width),
                height: Number(raw.height),
                ...(typeof raw.zoomFactor === "number"
                  ? { zoomFactor: raw.zoomFactor }
                  : {}),
              }),
            }
          }
          case "dock-set-input-focus": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const suppressed = Boolean(args[0])
            dk.setInputFocusSuppressed(suppressed)
            return { ok: true, value: { suppressed } }
          }
          case "dock-tabs": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            return { ok: true, value: await trackDockOp(dk.refreshTabs()) }
          }
          case "dock-tab-new": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const url = typeof args[0] === "string" ? args[0] : ""
            return { ok: true, value: await trackDockOp(dk.newTab(url)) }
          }
          case "dock-tab-activate": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const targetId = typeof args[0] === "string" ? args[0] : ""
            return {
              ok: true,
              value: await trackDockOp(dk.activateTab(targetId)),
            }
          }
          case "dock-tab-close": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const targetId = typeof args[0] === "string" ? args[0] : ""
            return {
              ok: true,
              value: await trackDockOp(dk.closeTab(targetId)),
            }
          }
          case "dock-navigate": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const url = typeof args[0] === "string" ? args[0] : ""
            const targetId = typeof args[1] === "string" ? args[1] : ""
            return {
              ok: true,
              value: await trackDockOp(dk.navigate(url, targetId)),
            }
          }
          case "dock-back": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const targetId = typeof args[0] === "string" ? args[0] : ""
            return { ok: true, value: await trackDockOp(dk.goBack(targetId)) }
          }
          case "dock-forward": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const targetId = typeof args[0] === "string" ? args[0] : ""
            return {
              ok: true,
              value: await trackDockOp(dk.goForward(targetId)),
            }
          }
          case "dock-reload": {
            if (!dk) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot use the docked browser while this device is being revoked.",
              }
            }
            const targetId = typeof args[0] === "string" ? args[0] : ""
            return { ok: true, value: await trackDockOp(dk.reload(targetId)) }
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
          case "import-open-files-and-folders":
          case "import-open-full-disk-access": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot open System Settings while this device is being revoked.",
              }
            }
            if (activeImportOp) {
              return {
                ok: false,
                code: "import_in_progress",
                error:
                  "Wait for the active browser import to finish before opening System Settings.",
              }
            }
            if (process.platform !== "darwin") {
              return {
                ok: false,
                code: "unsupported_platform",
                error: "Privacy settings are only available on macOS.",
              }
            }
            const openExt =
              options.openExternal ?? ((url: string) => shell.openExternal(url))
            await openExt(
              operation === "import-open-files-and-folders"
                ? FILES_AND_FOLDERS_SETTINGS_URL
                : FULL_DISK_ACCESS_SETTINGS_URL
            )
            return { ok: true, value: { opened: true } }
          }
          case "companion-status":
            return { ok: true, value: comp.status() }
          case "companion-register": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot register the HeyDitto native host while this device is being revoked.",
              }
            }
            const extId = typeof args[0] === "string" ? args[0].trim() : ""
            return { ok: true, value: await comp.registerNativeHost(extId) }
          }
          case "companion-unregister": {
            const opts =
              args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
                ? (args[0] as { clearCustomExtensionId?: boolean })
                : {}
            return {
              ok: true,
              value: await comp.unregisterNativeHost({
                clearCustomExtensionId: opts.clearCustomExtensionId === true,
              }),
            }
          }
          case "companion-open-install": {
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
                  "Another browser import or extension install operation is already running.",
              }
            }
            const extId = typeof args[0] === "string" ? args[0].trim() : ""
            const op = comp.openInstallPage(extId)
            activeImportOp = op
            try {
              return { ok: true, value: await op }
            } finally {
              if (activeImportOp === op) activeImportOp = null
            }
          }
          case "companion-take-over": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change browser control while this device is being revoked.",
              }
            }
            const reason = typeof args[0] === "string" ? args[0].trim() : ""
            return {
              ok: true,
              value: await comp.handleTakeOver({
                reason: reason || "desktop_take_over",
              }),
            }
          }
          case "companion-hand-back": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change browser control while this device is being revoked.",
              }
            }
            const note = typeof args[0] === "string" ? args[0].trim() : ""
            return {
              ok: true,
              value: await comp.handleHandBack({ note }),
            }
          }
          case "site-skills-list": {
            const drvWithSkills = drv as LocalBrowserDriverLike & {
              siteSkills?: { list?: () => unknown }
            }
            return {
              ok: true,
              value: drvWithSkills.siteSkills?.list?.() ?? [],
            }
          }
          case "browsing-issues": {
            const drvWithIssues = drv as LocalBrowserDriverLike & {
              getBrowsingIssues?: () => unknown
            }
            return {
              ok: true,
              value: drvWithIssues.getBrowsingIssues?.() ?? [],
            }
          }
          case "settings-get": {
            return {
              ok: true,
              value: ensureSettingsStore().getSettings(),
            }
          }
          case "settings-update": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change browser settings while this device is being revoked.",
              }
            }
            const patch =
              args[0] && typeof args[0] === "object"
                ? (args[0] as Record<string, unknown>)
                : {}
            if (
              typeof patch.engine === "string" &&
              (activeImportOp || activeLauncherOp)
            ) {
              return {
                ok: false,
                code: "operation-in-progress",
                error:
                  "Wait for the current browser import or launch to finish before switching engines.",
              }
            }
            const nextSettings = ensureSettingsStore().updateSettings(patch)
            await swapEngineRuntimeIfNeeded(event)
            return {
              ok: true,
              value: nextSettings,
            }
          }
          case "settings-upsert-site": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change website permissions while this device is being revoked.",
              }
            }
            const rule =
              args[0] && typeof args[0] === "object"
                ? (args[0] as Record<string, unknown>)
                : {}
            try {
              return {
                ok: true,
                value: ensureSettingsStore().upsertSitePermission(rule),
              }
            } catch (error) {
              return {
                ok: false,
                code: "invalid-site-rule",
                error:
                  error instanceof Error
                    ? error.message
                    : "Could not save website permission rule.",
              }
            }
          }
          case "settings-remove-site": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change website permissions while this device is being revoked.",
              }
            }
            const pattern = typeof args[0] === "string" ? args[0] : ""
            return {
              ok: true,
              value: ensureSettingsStore().removeSitePermission(pattern),
            }
          }
          case "settings-clear-history": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot clear browsing history while this device is being revoked.",
              }
            }
            return {
              ok: true,
              value: ensureSettingsStore().clearBrowsingHistory(),
            }
          }
          case "settings-clear-downloads": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot clear download history while this device is being revoked.",
              }
            }
            return {
              ok: true,
              value: ensureSettingsStore().clearDownloadHistory(),
            }
          }
          case "settings-clear-browsing-data": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot clear browsing data while this device is being revoked.",
              }
            }
            if (activeImportOp || activeDockOps.size > 0 || activeLauncherOp) {
              return {
                ok: false,
                code: "browser_operation_in_progress",
                error:
                  "Wait for active browser import or window operations to finish before clearing browsing data.",
              }
            }
            const store = ensureSettingsStore()
            const wipeOp = (async () => {
              await rt.wipeProfile()
              await clearStagedDownloadsBestEffort()
              store.clearBrowsingHistory()
              store.clearDownloadHistory()
              return store.getSettings()
            })()
            activeImportOp = wipeOp
            try {
              return {
                ok: true,
                value: await wipeOp,
              }
            } finally {
              if (activeImportOp === wipeOp) activeImportOp = null
            }
          }
          case "settings-pick-download-dir": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot change download location while this device is being revoked.",
              }
            }
            const parentWin = BrowserWindow.fromWebContents(event.sender)
            const picked = parentWin
              ? await dialog.showOpenDialog(parentWin, {
                  title: "Choose download location",
                  properties: ["openDirectory", "createDirectory"],
                })
              : await dialog.showOpenDialog({
                  title: "Choose download location",
                  properties: ["openDirectory", "createDirectory"],
                })
            if (picked.canceled || !picked.filePaths?.[0]) {
              return {
                ok: true,
                value: ensureSettingsStore().getSettings(),
              }
            }
            return {
              ok: true,
              value: ensureSettingsStore().updateSettings({
                downloadLocation: picked.filePaths[0],
              }),
            }
          }
          case "extensions-list": {
            const rtWithExt = rt as BrowserRuntime & {
              listExtensions?: () => unknown[]
            }
            return {
              ok: true,
              value:
                typeof rtWithExt.listExtensions === "function"
                  ? rtWithExt.listExtensions()
                  : [],
            }
          }
          case "extensions-load-unpacked": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot load browser extensions while this device is being revoked.",
              }
            }
            const rtWithExt = rt as BrowserRuntime & {
              loadUnpackedExtension?: (dirPath: string) => Promise<unknown>
            }
            if (typeof rtWithExt.loadUnpackedExtension !== "function") {
              return {
                ok: false,
                code: "extensions_unsupported",
                error:
                  "Active browser runtime does not support loading unpacked extensions.",
              }
            }
            const parentWin = BrowserWindow.fromWebContents(event.sender)
            const picked = parentWin
              ? await dialog.showOpenDialog(parentWin, {
                  title: "Load unpacked browser extension",
                  properties: ["openDirectory"],
                })
              : await dialog.showOpenDialog({
                  title: "Load unpacked browser extension",
                  properties: ["openDirectory"],
                })
            if (picked.canceled || !picked.filePaths?.[0]) {
              return { ok: false, code: "cancelled" }
            }
            if (revoking || closed) {
              return {
                ok: false,
                code: revoking ? "device_revoked" : "closed",
                error:
                  "Cannot load browser extensions while this browser is closing or being revoked.",
              }
            }
            return {
              ok: true,
              value: await rtWithExt.loadUnpackedExtension(picked.filePaths[0]),
            }
          }
          case "extensions-remove": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot remove browser extensions while this device is being revoked.",
              }
            }
            const rtWithExt = rt as BrowserRuntime & {
              removeExtension?: (extensionId: string) => Promise<unknown>
            }
            if (typeof rtWithExt.removeExtension !== "function") {
              return {
                ok: false,
                code: "extensions_unsupported",
                error:
                  "Active browser runtime does not support removing extensions.",
              }
            }
            const extensionId =
              typeof args[0] === "string" ? args[0].trim() : ""
            return {
              ok: true,
              value: await rtWithExt.removeExtension(extensionId),
            }
          }
          case "extensions-install-web-store": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot install browser extensions while this device is being revoked.",
              }
            }
            const rtWithExt = rt as BrowserRuntime & {
              installWebStoreExtension?: (
                extensionIdOrUrl: string
              ) => Promise<unknown>
            }
            if (typeof rtWithExt.installWebStoreExtension !== "function") {
              return {
                ok: false,
                code: "extensions_unsupported",
                error:
                  "Active browser runtime does not support installing Chrome Web Store extensions.",
              }
            }
            const extensionIdOrUrl =
              typeof args[0] === "string" ? args[0].trim() : ""
            return {
              ok: true,
              value: await rtWithExt.installWebStoreExtension(extensionIdOrUrl),
            }
          }
          case "extensions-open-web-store": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot open the Chrome Web Store while this device is being revoked.",
              }
            }
            const rtWithExt = rt as BrowserRuntime & {
              openChromeWebStore?: (extensionId?: string) => Promise<unknown>
            }
            if (typeof rtWithExt.openChromeWebStore !== "function") {
              return {
                ok: false,
                code: "extensions_unsupported",
                error:
                  "Switch to Ditto Browser (Electron) to browse and install extensions from the Chrome Web Store.",
              }
            }
            const extensionId =
              typeof args[0] === "string" ? args[0].trim() : ""
            return {
              ok: true,
              value: await rtWithExt.openChromeWebStore(extensionId),
            }
          }
          case "download-staging-list": {
            return {
              ok: true,
              value: ensureDownloadStager().listStaged(),
            }
          }
          case "download-staging-remove": {
            if (revoking) {
              return {
                ok: false,
                code: "device_revoked",
                error:
                  "Cannot modify staged files while this device is being revoked.",
              }
            }
            const stagedId = typeof args[0] === "string" ? args[0].trim() : ""
            return {
              ok: true,
              value: {
                removed: await ensureDownloadStager().removeStaged(stagedId),
              },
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
    unsubscribeSpaceChanges()
    const currentDock = dock
    dock = undefined
    currentDock?.dispose()
    launcherCoordinator.clearPending()
    const currentDriver = driver
    const currentRuntime = runtime
    const currentCompanion = companion
    const pendingDockOps = Array.from(activeDockOps)
    const pendingEngineSwap = engineSwapOp
    closePromise = (async () => {
      if (pendingEngineSwap) {
        await pendingEngineSwap.catch(() => {})
      }
      const swapDock = dock as DockControllerLike | undefined
      if (swapDock && swapDock !== currentDock) {
        dock = undefined
        swapDock.dispose()
      }
      const companionsToClose = new Set(
        [currentCompanion, companion].filter(
          Boolean
        ) as BrowserCompanionBridgeLike[]
      )
      for (const comp of companionsToClose) {
        await comp.close().catch(() => {})
      }
      const driversToStop = new Set(
        [currentDriver, driver].filter(Boolean) as LocalBrowserDriverLike[]
      )
      for (const drv of driversToStop) {
        await Promise.race([
          drv.stopAutomation("app_quit").catch(() => {}),
          new Promise<void>((resolveTimer) => {
            const t = setTimeout(resolveTimer, 2_000)
            t.unref?.()
          }),
        ])
      }
      const allPendingDockOps = Array.from(
        new Set([...pendingDockOps, ...Array.from(activeDockOps)])
      )
      const runtimesToClose = new Set(
        [currentRuntime, runtime].filter(Boolean) as BrowserRuntime[]
      )
      if (allPendingDockOps.length > 0) {
        let dockDrainSettled = false
        const dockDrain = Promise.allSettled(allPendingDockOps).finally(() => {
          dockDrainSettled = true
        })
        await Promise.race([
          dockDrain,
          new Promise<void>((resolveTimer) => {
            const t = setTimeout(resolveTimer, 12_000)
            t.unref?.()
          }),
        ])
        if (!dockDrainSettled && runtimesToClose.size > 0) {
          void dockDrain.finally(() => {
            for (const rt of runtimesToClose) {
              if (closed || rt !== runtime) {
                void rt.close("app_quit").catch(() => {})
              }
            }
          })
        }
      }
      for (const rt of runtimesToClose) {
        await rt.close("app_quit").catch(() => {})
      }
    })()
    return closePromise
  }

  app.on("before-quit", (event) => {
    if (
      allowQuit ||
      (!driver &&
        !runtime &&
        !companion &&
        !dock &&
        !engineSwapOp &&
        activeDockOps.size === 0)
    )
      return
    event.preventDefault()
    if (quitDrainScheduled) return
    quitDrainScheduled = true
    const quitTimeoutMs =
      activeDockOps.size > 0 || engineSwapOp ? 15_000 : 5_000
    void Promise.race([
      close(),
      new Promise<void>((resolveTimer) => {
        const t = setTimeout(resolveTimer, quitTimeoutMs)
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
        activeEngineKind = null
        // Always rebuild importer and companion alongside runtime; activeImportOp
        // already guards concurrency in this closure and retains the in-flight instance.
        importer = undefined
        companion = undefined
        dock = undefined
      }, 0)
      timer.unref?.()
    })
  })

  return {
    chatHost: () => {
      if (process.platform !== "darwin" || !dock?.status().docked) return
      const pid = (runtime?.status() as { pid?: number } | undefined)?.pid
      const launcher = join(
        getBundledLauncherPath(),
        "Contents",
        "MacOS",
        BROWSER_LAUNCHER_EXECUTABLE
      )
      if (pid && Number.isInteger(pid) && pid > 1 && existsSync(launcher))
        return { pid, launcher }
    },
    getRuntime: () => ensureInstances().runtime,
    getDriver: () => ensureInstances().driver,
    getDownloadStager: () => ensureDownloadStager(),
    createCodeModeClient: (clientOpts: Record<string, unknown> = {}) => {
      const { createBrowserCodeModeClient } = options.nativeRequire(
        runtimeModulePath("browser-codemode-client.cjs")
      ) as {
        createBrowserCodeModeClient: (
          opts: Record<string, unknown>
        ) => Record<string, unknown>
      }
      return createBrowserCodeModeClient({
        ...clientOpts,
        driver: ensureInstances().driver,
      })
    },
    getSettings: () => ensureSettingsStore().getSettings(),
    getAutonomousSocialOrigins: () =>
      ensureSettingsStore().getAutonomousSocialOrigins(),
    stopAutomation: async (reason = "stopped") => {
      if (driver) {
        await driver.stopAutomation(reason)
      } else if (runtime) {
        await runtime.stopAutomation(reason)
      }
      automationDriving = false
      options.onActivity?.({ driving: false })
      companion?.updateLocalPolicyState()
    },
    syncCompanionControlState: (state) => {
      lastControlState = state
      companion?.updateControlState(state)
    },
    syncCompanionRelayStatus: (status) => {
      lastRelayStatus = status
      companion?.updateRelayStatus(status)
    },
    syncCompanionPolicyState: () => {
      companion?.updateLocalPolicyState()
    },
    handleOpenBrowserUrl: (rawUrl: string) =>
      launcherCoordinator.handleIncomingUrl(rawUrl),
    handleDeviceRevoked,
    close,
  }
}
