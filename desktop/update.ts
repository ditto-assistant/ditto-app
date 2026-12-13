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
import { join } from "node:path"
import { BUNDLED_APP_ORIGIN } from "./bundledRenderer"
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
export const UPDATE_STATE_CHANNEL = "desktop:update-state"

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
}

export type DesktopUpdateMethod = "state" | "check" | "download" | "install"

export interface DesktopUpdaterHandle {
  check: () => Promise<void>
  handle(
    method: unknown,
    sender: WebContents
  ): Promise<DesktopUpdateSnapshot | null>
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
  // Renderers whose bundle draws the update button. Dropped when the page
  // reloads (it may come back as an older bundle) or the contents go away.
  const listeners = new Set<WebContents>()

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
    await controller.check()
    checkedAt = Date.now()
    broadcast()
  }

  async function downloadQuietly() {
    if (controller.state.kind === "error" && failed === "download") {
      await checkQuietly(true)
    }
    if (controller.state.kind !== "available") return
    await controller.download()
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

  return {
    check: () => run(true),
    async handle(method, sender) {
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
