import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Notification,
  powerMonitor,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { join, resolve } from "node:path"
import { installDesktopQuitDrain } from "./unload"

export const COMPUTER_LIVE_CHANNEL = "desktop:computer-live"
export const COMPUTER_LIVE_EVENT_CHANNEL = "desktop:computer-live-event"
const UNAVAILABLE_STATUS = {
  available: false,
  computer: {
    enabled: false,
    running: false,
    accessibility: false,
    screenRecording: false,
  },
  live: { active: false },
}

interface ComputerLiveHost {
  handle(operation: unknown, ...args: unknown[]): Promise<unknown>
  stop(reason: string): Promise<unknown>
  close(): Promise<void>
}

interface ComputerLiveOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
}

// Computer Use and Live (DITTO-1606, DITTO-1001, DITTO-1420). All policy lives
// in desktop/runtime/computer-live-host.cjs; this only binds it to Electron.
export function registerComputerLive(options: ComputerLiveOptions): void {
  let host: ComputerLiveHost | undefined
  let closing: Promise<void> | undefined

  const mainWindow = () =>
    BrowserWindow.getAllWindows().find(
      (window) =>
        !window.isDestroyed() && options.isAppContents(window.webContents)
    )
  const emit = (event: unknown) => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed() && options.isAppContents(window.webContents))
        window.webContents.send(COMPUTER_LIVE_EVENT_CHANNEL, event)
  }
  // A parentless message box stalls the main process and opens behind the app
  // the person is using during Live: use a sheet only when Ditto is in front.
  const notify = (message: string, detail: string) => {
    const window = mainWindow()
    const sheet = () => {
      if (!window || window.isDestroyed()) return
      window.show()
      void dialog.showMessageBox(window, { type: "warning", message, detail })
    }
    if (window?.isFocused()) return sheet()
    const notification = new Notification({ title: message, body: detail })
    notification.once("failed", sheet)
    notification.show()
  }

  const getHost = () => {
    if (!host) {
      const { createComputerLiveHost } = options.nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/computer-live-host.cjs")
          : resolve(
              options.desktopMainDir,
              "../../desktop/runtime/computer-live-host.cjs"
            )
      ) as {
        createComputerLiveHost(options: unknown): ComputerLiveHost
      }
      host = createComputerLiveHost({
        electron: { ipcMain, globalShortcut },
        userDataDir: app.getPath("userData"),
        logsDir: app.getPath("logs"),
        getMainWindow: mainWindow,
        emit,
        notify,
        logError: options.logError,
      })
    }
    return host
  }

  ipcMain.handle(
    COMPUTER_LIVE_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closing || !options.trustedSender(event))
        return { ok: false, code: "unauthorized" }
      // Nothing native starts until the renderer reports the flag is on.
      if (!host && !(operation === "set-available" && args[0] === true))
        return operation === "status"
          ? { ok: true, value: UNAVAILABLE_STATUS }
          : { ok: false, code: "unavailable" }
      try {
        return await getHost().handle(operation, ...args)
      } catch (error) {
        options.logError("Computer Use operation failed", error)
        return { ok: false, code: "computer-live-failed" }
      }
    }
  )

  // Nobody is at the screen to watch or stop the agent.
  powerMonitor.on("suspend", () => void host?.stop("suspend"))
  powerMonitor.on("lock-screen", () => void host?.stop("lock-screen"))

  installDesktopQuitDrain(app, {
    hasRuntime: () => !!host,
    onStart: () => {},
    drain: async () => {
      const current = host!
      host = undefined
      closing = current.close()
      await closing
    },
    onError: (error) => options.logError("Computer Use did not stop", error),
  })
  app.on("will-quit", () => globalShortcut.unregisterAll())
}
