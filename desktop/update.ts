import { app, autoUpdater, dialog, net, Notification } from "electron"
import type { MacUpdater } from "electron-updater"
import { join } from "node:path"
import { UpdateController, type UpdateInfo } from "./updateController"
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
}): { check: () => Promise<void> } | undefined {
  if (
    !app.isPackaged ||
    process.platform !== "darwin" ||
    process.arch !== "arm64" ||
    !["", "production"].includes(options.releaseChannel.trim().toLowerCase()) ||
    options.appOrigin !== "https://assistant.heyditto.ai"
  )
    return

  let updater: MacUpdater | undefined
  let dialogOpen = false
  const controller = new UpdateController(
    async () => {
      const response = await net.fetch(LATEST, {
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
        updater.on("error", () => {})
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
            const onReady = () => resolve()
            const onError = () => reject(new Error("Native update failed"))
            autoUpdater.once("update-downloaded", onReady)
            autoUpdater.once("error", onError)
            removeListeners = () => {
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
    }
  )

  async function check(manual: boolean) {
    if (dialogOpen) {
      if (manual && controller.state.kind === "downloading") {
        await dialog.showMessageBox({
          type: "info",
          message: "Downloading the update",
          detail: "Ditto will let you know when it is ready.",
        })
      }
      return
    }
    dialogOpen = true
    try {
      const state = await controller.check()
      if (state.kind === "available") {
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
        if (answer.response !== 1) return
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
      }
    } finally {
      dialogOpen = false
    }
  }
  const run = (manual: boolean) => check(manual).catch(() => {})
  setTimeout(() => void run(false), 30_000).unref()
  setInterval(() => void run(false), CHECK_INTERVAL).unref()
  return { check: () => run(true) }
}
