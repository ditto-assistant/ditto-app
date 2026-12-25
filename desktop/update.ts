import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  net,
  Notification,
} from "electron"
import type { WebContents } from "electron"
import type { MacUpdater, NsisUpdater } from "electron-updater"
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { BUNDLED_APP_ORIGIN } from "./bundledRenderer"
import {
  DEFAULT_AUTO_UPDATE_QUIET_MS,
  DEFAULT_AUTO_UPDATE_SYSTEM_IDLE_SECONDS,
  type LocalActivityRegistry,
} from "./localActivityRegistry"
import {
  UpdateController,
  type UpdateInfo,
  UpdateStagingTimeout,
} from "./updateController"
import { selectUpdateRelease } from "./updateRelease"
import { closeWindowsForRestart } from "./updateRestart"

const LATEST =
  "https://api.github.com/repos/ditto-assistant/ditto-desktop-releases/releases/latest"
const CHECK_INTERVAL = 6 * 60 * 60 * 1000
const IDLE_POLL_INTERVAL_MS = 60_000
const UPDATE_PREFS_FILENAME = "update-preferences.json"
export const UPDATE_STATE_CHANNEL = "desktop:update-state"

function readAutoUpdatePreference(userDataDir?: string): boolean {
  if (!userDataDir) return false
  const prefsPath = join(userDataDir, UPDATE_PREFS_FILENAME)
  try {
    const stat = lstatSync(prefsPath)
    if (stat.isSymbolicLink() || !stat.isFile()) return false
    const parsed = JSON.parse(readFileSync(prefsPath, "utf8")) as unknown
    return (
      Boolean(parsed) &&
      typeof parsed === "object" &&
      (parsed as { autoUpdateWhenIdle?: unknown }).autoUpdateWhenIdle === true
    )
  } catch {
    // Fail closed to default OFF if missing or corrupt.
    return false
  }
}

function writeAutoUpdatePreference(
  userDataDir: string | undefined,
  enabled: boolean
): void {
  if (!userDataDir) return
  const prefsPath = join(userDataDir, UPDATE_PREFS_FILENAME)
  mkdirSync(dirname(prefsPath), { recursive: true, mode: 0o700 })
  try {
    const existing = lstatSync(prefsPath)
    if (existing.isSymbolicLink()) {
      throw new Error("Refusing to write update preferences through symlink")
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err
  }
  const tmpPath = `${prefsPath}.${process.pid}.tmp`
  writeFileSync(
    tmpPath,
    `${JSON.stringify({ autoUpdateWhenIdle: Boolean(enabled) }, null, 2)}\n`,
    { mode: 0o600 }
  )
  renameSync(tmpPath, prefsPath)
  if (process.platform !== "win32") {
    try {
      chmodSync(prefsPath, 0o600)
    } catch {
      // Best effort.
    }
  }
}

/**
 * What the renderer's update button draws. Sent on every change to each
 * renderer that asked for it; a renderer that never asks (an older cached
 * bundle) keeps the native dialogs instead.
 */
export interface DesktopUpdateSnapshot {
  kind:
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "downloading"
    | "ready"
    | "error"
    | "uncertain"
  /** The release on offer, kept through download and staging. */
  version: string | null
  currentVersion: string
  /** Whole-number download progress while downloading, when known. */
  percent: number | null
  /** The last check came from the person (menu or button), not the timer. */
  manual: boolean
  /** Which step failed when `kind` is "error". */
  failed: "check" | "download" | null
  /** Changes on every completed check so a renderer can show its result once. */
  checkedAt: number | null
  /** Increases with every change; a renderer keeps the newest it has seen. */
  seq: number
  /** Opt-in idle-only automatic download and restart preference (default OFF). */
  autoUpdateWhenIdle: boolean
  /** Human-readable blockers preventing an idle-only restart right now. */
  idleRestartBlockedReasons: string[]
}

export type DesktopUpdateMethod =
  | "state"
  | "check"
  | "download"
  | "install"
  | "set-auto-update-when-idle"

export interface DesktopUpdaterHandle {
  check: () => Promise<void>
  handle(
    method: unknown,
    sender: WebContents,
    arg?: unknown
  ): Promise<DesktopUpdateSnapshot | null>
  /** Evaluates the idle-only auto-update gate immediately (also invoked by the periodic timer). */
  evaluateIdleAutoUpdate?: () => Promise<boolean>
}

// This path runs only in packaged signed Apple-silicon macOS or Windows x64
// apps. Web, mobile, development, and non-production desktop builds never
// initialize the updater.
export function installDesktopUpdater(options: {
  nativeRequire: (id: string) => unknown
  releaseChannel: string
  appOrigin: string
  signedBuild: boolean
  logError: (message: string, error?: unknown) => void
  activityRegistry?: LocalActivityRegistry
  getSystemIdleTimeSeconds?: () => number
  onRestoreAfterIdleAbort?: () => void
  userDataDir?: string
  autoUpdateQuietMs?: number
  autoUpdateSystemIdleSeconds?: number
}): DesktopUpdaterHandle | undefined {
  const isMacArm64 = process.platform === "darwin" && process.arch === "arm64"
  const isWinX64 = process.platform === "win32" && process.arch === "x64"
  if (
    !app.isPackaged ||
    !options.signedBuild ||
    (!isMacArm64 && !isWinX64) ||
    !["", "production"].includes(options.releaseChannel.trim().toLowerCase()) ||
    options.appOrigin !== BUNDLED_APP_ORIGIN
  )
    return

  // Native Squirrel.Mac updater errors can arrive before the first check or
  // after its one-shot staging listeners have been removed.
  if (isMacArm64) {
    autoUpdater.on("error", (error) =>
      options.logError("Native updater error", error)
    )
  }

  let updater: MacUpdater | NsisUpdater | undefined
  let dialogOpen = false
  let declinedVersion: string | undefined
  let percent: number | null = null
  let manual = false
  let failed: DesktopUpdateSnapshot["failed"] = null
  let checkedAt: number | null = null
  let seq = 0
  let lastKind: DesktopUpdateSnapshot["kind"] = "idle"
  // The restart in flight, so a second press joins it.
  let restarting: Promise<DesktopUpdateSnapshot> | undefined
  let autoUpdateWhenIdle = readAutoUpdatePreference(options.userDataDir)
  const minQuietMs = options.autoUpdateQuietMs ?? DEFAULT_AUTO_UPDATE_QUIET_MS
  const minSystemIdleSeconds =
    options.autoUpdateSystemIdleSeconds ??
    DEFAULT_AUTO_UPDATE_SYSTEM_IDLE_SECONDS
  // Renderers whose bundle draws the update button. Dropped when the page
  // reloads (it may come back as an older bundle) or the contents go away.
  const listeners = new Set<WebContents>()

  const getIdleBlockedReasons = (): string[] => {
    if (!options.activityRegistry) return []
    const snap = options.activityRegistry.snapshot()
    const reasons = snap.activeWorkReasons.map((r) => r.label)
    if (
      reasons.length === 0 &&
      autoUpdateWhenIdle &&
      controller.state.kind === "ready"
    ) {
      if (snap.continuousQuietMs < minQuietMs) {
        const remainingMin = Math.max(
          1,
          Math.ceil((minQuietMs - snap.continuousQuietMs) / 60_000)
        )
        reasons.push(
          `Waiting for ${remainingMin} more minute${remainingMin === 1 ? "" : "s"} of continuous quiet`
        )
      }
      if (typeof options.getSystemIdleTimeSeconds !== "function") {
        reasons.push("Waiting for system input idle")
      } else {
        const idleSec = options.getSystemIdleTimeSeconds()
        if (!Number.isFinite(idleSec) || idleSec < minSystemIdleSeconds) {
          reasons.push("Waiting for system input idle")
        }
      }
    }
    return reasons
  }

  const snapshot = (): DesktopUpdateSnapshot => {
    const state = controller.state
    return {
      kind: state.kind,
      version: state.kind === "current" ? null : (controller.version ?? null),
      currentVersion: app.getVersion(),
      percent: state.kind === "downloading" ? percent : null,
      manual,
      failed: state.kind === "error" ? failed : null,
      checkedAt,
      seq,
      autoUpdateWhenIdle,
      idleRestartBlockedReasons: getIdleBlockedReasons(),
    }
  }
  const broadcast = () => {
    seq += 1
    const value = snapshot()
    for (const contents of listeners) {
      if (contents.isDestroyed()) listeners.delete(contents)
      else contents.send(UPDATE_STATE_CHANNEL, value)
    }
  }
  const listening = () => {
    for (const contents of listeners)
      if (contents.isDestroyed()) listeners.delete(contents)
    return listeners.size > 0
  }

  const controller = new UpdateController(
    async () => {
      const response = await net.fetch(LATEST, {
        credentials: "omit",
        headers: { Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(20_000),
      })
      if (response.status === 404) return null
      if (!response.ok) throw new Error("Release lookup failed")
      return selectUpdateRelease(
        await response.json(),
        app.getVersion(),
        process.platform,
        process.arch
      )
    },
    (release) => {
      const feedSuffix = isWinX64 ? /\/latest\.yml$/ : /\/latest-mac\.yml$/
      if (!updater) {
        const module = options.nativeRequire(
          join(app.getAppPath(), "desktop/runtime/updater.cjs")
        ) as typeof import("electron-updater")
        updater = isWinX64 ? new module.NsisUpdater() : new module.MacUpdater()
        updater.updateConfigPath = join(
          app.getAppPath(),
          "desktop/runtime/update-config.yml"
        )
        updater.setFeedURL({
          provider: "generic",
          url: release.feedURL.replace(feedSuffix, ""),
          // GitHub's asset host answers a multi-range request with 501, which
          // would turn every partial update into a full download.
          useMultipleRangeRequest: false,
        })
        updater.autoDownload = false
        updater.allowDowngrade = false
        updater.allowPrerelease = false
        // Squirrel (macOS) and NSIS (Windows) stage only after the person
        // accepts download. Once staged, updates install on normal quit/reopen;
        // no updater-initiated quit occurs.
        updater.autoInstallOnAppQuit = true
        updater.logger = null
        updater.on("error", (error) =>
          options.logError("Desktop updater error", error)
        )
        updater.on("download-progress", (progress: { percent?: number }) => {
          const next =
            typeof progress?.percent === "number" &&
            Number.isFinite(progress.percent)
              ? Math.min(100, Math.max(0, Math.floor(progress.percent)))
              : null
          if (next === percent || controller.state.kind !== "downloading")
            return
          percent = next
          broadcast()
        })
      } else {
        updater.setFeedURL({
          provider: "generic",
          url: release.feedURL.replace(feedSuffix, ""),
          // GitHub's asset host answers a multi-range request with 501, which
          // would turn every partial update into a full download.
          useMultipleRangeRequest: false,
        })
      }
      const instance = updater
      return {
        async checkForUpdates() {
          const result = await instance.checkForUpdates()
          return result
            ? {
                updateInfo: result.updateInfo as UpdateInfo,
                isUpdateAvailable: result.isUpdateAvailable,
              }
            : null
        },
        async downloadUpdate() {
          if (isWinX64) {
            // NsisUpdater downloads, checks SHA-512, verifies Authenticode
            // signature (when signed), and emits "update-downloaded" on itself
            // rather than Electron's macOS autoUpdater.
            let removeListeners = () => {}
            const staged = new Promise<void>((resolve, reject) => {
              const timer = setTimeout(
                () =>
                  reject(new UpdateStagingTimeout("Windows staging timed out")),
                15 * 60_000
              )
              const onReady = () => resolve()
              const onError = (err: unknown) =>
                reject(
                  err instanceof Error
                    ? err
                    : new Error("Windows update verification failed")
                )
              instance.once("update-downloaded", onReady)
              instance.once("error", onError)
              removeListeners = () => {
                clearTimeout(timer)
                instance.removeListener("update-downloaded", onReady)
                instance.removeListener("error", onError)
              }
            })
            try {
              await Promise.all([instance.downloadUpdate(), staged])
            } finally {
              removeListeners()
            }
            return
          }
          // The library's own downloaded event fires before native signature
          // validation; wait for Squirrel's event as well before saying ready.
          let removeListeners = () => {}
          const staged = new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
              () =>
                reject(new UpdateStagingTimeout("Native staging timed out")),
              15 * 60_000
            )
            const onReady = () => resolve()
            const onError = () => reject(new Error("Native update failed"))
            autoUpdater.once("update-downloaded", onReady)
            autoUpdater.once("error", onError)
            removeListeners = () => {
              clearTimeout(timer)
              autoUpdater.removeListener("update-downloaded", onReady)
              autoUpdater.removeListener("error", onError)
            }
          })
          try {
            await Promise.all([instance.downloadUpdate(), staged])
          } finally {
            removeListeners()
          }
        },
      }
    },
    (error) => options.logError("Desktop update failed", error),
    (state) => {
      if (state.kind === "downloading") percent = null
      // Which step failed follows from where it failed, whichever flow
      // (button or dialog) started it.
      if (state.kind === "error")
        failed = lastKind === "downloading" ? "download" : "check"
      lastKind = state.kind
      broadcast()
    }
  )

  async function checkQuietly(isManual: boolean) {
    if (
      ["checking", "downloading", "ready", "uncertain"].includes(
        controller.state.kind
      )
    ) {
      // Nothing new to learn; still answer a manual check visibly.
      if (isManual) {
        manual = true
        broadcast()
      }
      return
    }
    manual = isManual
    const checked = await controller.check()
    checkedAt = Date.now()
    broadcast()
    if (autoUpdateWhenIdle && checked.kind === "available") {
      await downloadQuietly()
    }
  }

  async function downloadQuietly() {
    if (controller.state.kind === "error" && failed === "download") {
      await checkQuietly(true)
    }
    if (controller.state.kind !== "available") return
    const downloaded = await controller.download()
    if (autoUpdateWhenIdle && downloaded.kind === "ready") {
      void evaluateIdleAutoUpdate().catch(logCheck)
    }
  }

  async function evaluateIdleAutoUpdate(): Promise<boolean> {
    if (!autoUpdateWhenIdle) return false
    if (controller.state.kind !== "ready" || !updater) return false
    if (restarting || dialogOpen) return false
    if (!options.activityRegistry) return false
    if (typeof options.getSystemIdleTimeSeconds !== "function") return false

    const idleSec = options.getSystemIdleTimeSeconds()
    if (!Number.isFinite(idleSec) || idleSec < minSystemIdleSeconds) {
      return false
    }
    if (!options.activityRegistry.tryBeginDrain(minQuietMs)) {
      return false
    }

    // Re-check OS idle time synchronously after acquiring the drain lock.
    const recheckedIdleSec = options.getSystemIdleTimeSeconds()
    if (
      !Number.isFinite(recheckedIdleSec) ||
      recheckedIdleSec < minSystemIdleSeconds ||
      options.activityRegistry.wasDrainInterrupted()
    ) {
      options.activityRegistry.endDrain()
      return false
    }

    const staged = updater
    let installed = false
    const attempt = closeWindowsForRestart({
      windows: BrowserWindow.getAllWindows().sort(
        (a, b) => Number(isAppWindow(b)) - Number(isAppWindow(a))
      ),
      // Never force-close or pop a modal during an unattended idle restart:
      // any renderer beforeunload guard cleanly aborts the attempt.
      confirm: () => false,
      onAllClosed: () => {
        if (
          options.activityRegistry?.wasDrainInterrupted() ||
          !options.activityRegistry?.isIdle()
        ) {
          options.activityRegistry?.endDrain()
          options.onRestoreAfterIdleAbort?.()
          return
        }
        installed = true
        try {
          staged.quitAndInstall()
        } catch (error) {
          app.relaunch()
          app.quit()
          throw error
        }
      },
    })
      .then((result) => {
        if (result !== "closed" || !installed) {
          options.activityRegistry?.endDrain()
        }
        broadcast()
        return snapshot()
      })
      .catch((error: unknown) => {
        options.activityRegistry?.endDrain()
        options.logError("Idle desktop auto-update restart failed", error)
        broadcast()
        return snapshot()
      })
      .finally(() => {
        restarting = undefined
      })

    restarting = attempt
    await attempt
    return installed
  }

  // The native dialogs remain for a renderer that cannot draw the button
  // (an older cached bundle, or no window open).
  async function check(manual: boolean) {
    // An open dialog owns the flow until it closes, even if a page
    // subscribed meanwhile: a second check would change the state under it.
    if (dialogOpen) {
      if (
        manual &&
        (controller.state.kind === "downloading" ||
          controller.state.kind === "checking")
      ) {
        await dialog.showMessageBox({
          type: "info",
          message:
            controller.state.kind === "checking"
              ? "Checking for updates"
              : "Downloading the update",
          detail: "Ditto will let you know when it is ready.",
        })
      }
      return
    }
    if (listening()) return checkQuietly(manual)
    dialogOpen = true
    try {
      const state = await controller.check()
      if (state.kind === "available") {
        if (!manual && declinedVersion === state.version) return
        const answer = await dialog.showMessageBox({
          type: "info",
          title: "Ditto update",
          message: `Ditto ${state.version} is available`,
          detail:
            "Download the update now. It will be installed the next time you quit and reopen Ditto. Finish active work before quitting.",
          buttons: ["Not now", "Download"],
          defaultId: 1,
          cancelId: 0,
        })
        if (answer.response !== 1) {
          declinedVersion = state.version
          return
        }
        if (Notification.isSupported()) {
          new Notification({
            title: "Downloading Ditto update",
            body: "Ditto will let you know when it is ready.",
          }).show()
        }
        const downloaded = await controller.download()
        if (downloaded.kind === "ready") {
          await dialog.showMessageBox({
            type: "info",
            message: "Update ready",
            detail:
              "Quit and reopen Ditto when you are ready. Your active work will not be interrupted by the updater.",
          })
        } else if (downloaded.kind === "uncertain") {
          await dialog.showMessageBox({
            type: "warning",
            message: "Couldn’t confirm the update",
            detail:
              "The update may finish in the background. Quit and reopen Ditto when convenient, then check the version before trying again.",
          })
        } else {
          await dialog.showMessageBox({
            type: "warning",
            message: "Couldn’t download or verify the update",
            detail: isWinX64
              ? "Check your connection and try again from Help → Check for Updates."
              : "Check your connection and try again from Ditto → Check for Updates.",
          })
        }
      } else if (manual && state.kind === "current") {
        await dialog.showMessageBox({
          type: "info",
          message: "No update available",
        })
      } else if (manual && state.kind === "ready") {
        await dialog.showMessageBox({
          type: "info",
          message: "Update ready",
          detail: "Quit and reopen Ditto when you are ready.",
        })
      } else if (manual && state.kind === "error") {
        await dialog.showMessageBox({
          type: "warning",
          message: "Couldn’t check for updates",
          detail: "Check your connection and try again.",
        })
      } else if (manual && state.kind === "uncertain") {
        await dialog.showMessageBox({
          type: "warning",
          message: "Couldn’t confirm the update",
          detail:
            "Quit and reopen Ditto when convenient, then check the version before trying again.",
        })
      }
    } finally {
      dialogOpen = false
    }
  }
  const run = (manual: boolean) =>
    check(manual).catch((error) =>
      options.logError("Desktop update dialog failed", error)
    )
  setTimeout(() => void run(false), 30_000).unref()
  setInterval(() => void run(false), CHECK_INTERVAL).unref()
  if (options.activityRegistry) {
    setInterval(() => {
      if (autoUpdateWhenIdle && controller.state.kind === "ready") {
        void evaluateIdleAutoUpdate().catch(logCheck)
      }
    }, IDLE_POLL_INTERVAL_MS).unref()
    options.activityRegistry.onChange(() => {
      if (autoUpdateWhenIdle && controller.state.kind === "ready") {
        broadcast()
      }
    })
  }

  return {
    check: () => run(true),
    evaluateIdleAutoUpdate,
    async handle(method, sender, arg) {
      switch (method as DesktopUpdateMethod) {
        case "state":
          if (!listeners.has(sender)) {
            listeners.add(sender)
            // Only a new document can be an older bundle without the button.
            // Not "did-start-loading": Electron also fires it for an iframe
            // load and an in-page pushState, so every route change in the
            // app would silently drop the page.
            const drop = () => {
              listeners.delete(sender)
              sender.off("destroyed", drop)
              sender.off("did-navigate", drop)
              sender.off("render-process-gone", drop)
            }
            sender.on("destroyed", drop)
            sender.on("did-navigate", drop)
            sender.on("render-process-gone", drop)
          }
          return snapshot()
        case "check":
          if (!dialogOpen) await checkQuietly(true).catch(logCheck)
          return snapshot()
        case "download":
          if (!dialogOpen) await downloadQuietly().catch(logCheck)
          return snapshot()
        case "install":
          return restart()
        case "set-auto-update-when-idle": {
          const next = Boolean(arg)
          try {
            writeAutoUpdatePreference(options.userDataDir, next)
            autoUpdateWhenIdle = next
            broadcast()
            if (!dialogOpen) {
              if (autoUpdateWhenIdle && controller.state.kind === "available") {
                void downloadQuietly().catch(logCheck)
              } else if (
                autoUpdateWhenIdle &&
                controller.state.kind === "ready"
              ) {
                void evaluateIdleAutoUpdate().catch(logCheck)
              }
            }
          } catch (error) {
            options.logError("Failed to persist auto-update preference", error)
          }
          return snapshot()
        }
        default:
          return null
      }
    },
  }

  // Only after the person chose Restart. Every window closes first, asking
  // about unsaved work a page guards, then the staged update installs as
  // Ditto quits and Squirrel or the installer reopens it.
  function restart(): Promise<DesktopUpdateSnapshot> {
    const kind = controller.state.kind
    const staged = updater
    if (!(kind === "ready" && staged) && kind !== "uncertain")
      return Promise.resolve(snapshot())
    restarting ??= closeWindowsForRestart({
      // App windows first: they hold the pages that guard unsaved work.
      windows: BrowserWindow.getAllWindows().sort(
        (a, b) => Number(isAppWindow(b)) - Number(isAppWindow(a))
      ),
      confirm: (window) =>
        dialog.showMessageBoxSync(window, {
          type: "warning",
          message: "Restart Ditto to update?",
          detail:
            "Something in Ditto isn’t saved yet, like an active call, a file you’re editing or a draft. Restarting now may lose it.",
          buttons: ["Cancel", "Restart Anyway"],
          defaultId: 0,
          cancelId: 0,
        }) === 1,
      onAllClosed: () => {
        if (kind === "ready" && staged) {
          try {
            staged.quitAndInstall()
          } catch (error) {
            // Every window is already gone. Reopen Ditto rather than leave it
            // running without one; the staged update installs as it quits.
            app.relaunch()
            app.quit()
            throw error
          }
        } else {
          app.relaunch()
          app.quit()
        }
      },
    })
      .then((result) => {
        // Declined: the person kept their work, and the button stays.
        if (result === "timeout")
          throw new Error("A window did not close for the update restart")
        return snapshot()
      })
      .catch((error: unknown) => {
        // The renderer says the restart did not start.
        options.logError("Desktop update restart failed", error)
        throw new Error("Restart failed")
      })
      .finally(() => {
        restarting = undefined
      })
    return restarting
  }

  function isAppWindow(window: BrowserWindow) {
    // Not URL.origin: a custom scheme's origin reads "null".
    try {
      const url = window.webContents.getURL()
      return (
        url === options.appOrigin || url.startsWith(`${options.appOrigin}/`)
      )
    } catch {
      return false
    }
  }

  function logCheck(error: unknown) {
    options.logError("Desktop update action failed", error)
  }
}
