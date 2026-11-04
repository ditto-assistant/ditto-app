import { app, autoUpdater, dialog, net, Notification } from "electron"
import type { MacUpdater } from "electron-updater"
import { join } from "node:path"
import {
  UpdateController,
  type UpdateInfo,
  UpdateStagingTimeout,
} from "./updateController"
import { selectUpdateRelease } from "./updateRelease"

const LATEST =
  "https://api.github.com/repos/ditto-assistant/ditto-desktop-releases/releases/latest"
const CHECK_INTERVAL = 6 * 60 * 60 * 1000

// This path runs only in packaged Apple-silicon macOS apps. Web, mobile,
// development, and non-production desktop builds never initialize the updater.
export function installDesktopUpdater(options: {
  nativeRequire: (id: string) => unknown
  releaseChannel: string
  appOrigin: string
  signedBuild: boolean
  logError: (message: string, error?: unknown) => void
}): { check: () => Promise<void> } | undefined {
  if (
    !app.isPackaged ||
    !options.signedBuild ||
    process.platform !== "darwin" ||
    process.arch !== "arm64" ||
    !["", "production"].includes(options.releaseChannel.trim().toLowerCase()) ||
    options.appOrigin !== "https://assistant.heyditto.ai"
  )
    return

  // Native updater errors can arrive before the first check or after its
  // one-shot staging listeners have been removed.
  autoUpdater.on("error", (error) =>
    options.logError("Native updater error", error)
  )

  let updater: MacUpdater | undefined
  let dialogOpen = false
  let declinedVersion: string | undefined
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
      if (!updater) {
        const module = options.nativeRequire(
          join(app.getAppPath(), "desktop/runtime/updater.cjs")
        ) as typeof import("electron-updater")
        updater = new module.MacUpdater()
        updater.updateConfigPath = join(
          app.getAppPath(),
          "desktop/runtime/update-config.yml"
        )
        updater.setFeedURL({
          provider: "generic",
          url: release.feedURL.replace(/\/latest-mac\.yml$/, ""),
        })
        updater.autoDownload = false
        updater.allowDowngrade = false
        updater.allowPrerelease = false
        // Squirrel stages only after the person accepts download. Once staged,
        // it installs on a normal quit/reopen; no updater-initiated quit occurs.
        updater.autoInstallOnAppQuit = true
        updater.logger = null
        updater.on("error", (error) =>
          options.logError("Desktop updater error", error)
        )
      } else {
        updater.setFeedURL({
          provider: "generic",
          url: release.feedURL.replace(/\/latest-mac\.yml$/, ""),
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
    (error) => options.logError("Desktop update failed", error)
  )

  async function check(manual: boolean) {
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
            detail:
              "Check your connection and try again from Ditto → Check for Updates.",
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
  return { check: () => run(true) }
}
