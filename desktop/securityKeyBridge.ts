import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  powerMonitor,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { join, resolve } from "node:path"

export const SECURITY_KEY_CHANNEL = "desktop:security-key"
export const SECURITY_KEY_EVENT_CHANNEL = "desktop:security-key-event"

interface SecurityKeyHost {
  handle(operation: unknown, ...args: unknown[]): Promise<unknown>
  stopForSuspend(): void
  resumeFromSuspend(): Promise<void>
  close(): Promise<void>
}

interface SecurityKeyBridgeOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
}

// Hardware security key passthrough for cloud computer_browser sessions.
// All origin/RP ID policy enforcement and mandatory per-use approval state
// live in desktop/runtime/security-key-host.cjs and
// desktop/runtime/src/security-key-policy.cjs; this binds them to Electron.
export function registerSecurityKeyBridge(
  options: SecurityKeyBridgeOptions
): void {
  let host: SecurityKeyHost | undefined
  let closing: Promise<void> | undefined

  const emit = (status: unknown) => {
    if (!(status as { pendingRequest?: unknown })?.pendingRequest)
      notice?.close()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents)) {
        window.webContents.send(SECURITY_KEY_EVENT_CHANNEL, status)
      }
    }
  }

  // Bring the Ditto Desktop window to the user's attention whenever a site in
  // the cloud computer requests hardware security key approval.
  let notice: Notification | undefined
  const onPrompt = (summary?: { operation?: string; phase?: string }) => {
    const win = BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && options.isAppContents(w.webContents)
    )
    if (!win) return
    if (
      !win.isFocused() &&
      summary?.phase === "awaiting_approval" &&
      Notification.isSupported()
    ) {
      notice?.close()
      notice = new Notification({
        title:
          summary.operation === "create"
            ? "Save a passkey?"
            : "Sign in with a passkey?",
        body: "Open Ditto to review the website and approve this request.",
      })
      notice.on("click", () => {
        if (!win.isDestroyed()) {
          win.show()
          win.focus()
        }
      })
      notice.show()
    }
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (process.platform === "darwin") {
      app.dock?.bounce?.("informational")
    } else if (process.platform === "win32") {
      win.flashFrame(true)
    }
  }

  const getParentWindowHandle = (): string => {
    if (process.platform !== "win32") return ""
    const win = BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && options.isAppContents(w.webContents)
    )
    if (!win) return ""
    try {
      const buf = win.getNativeWindowHandle()
      if (buf.length >= 8) return buf.readBigUInt64LE(0).toString(10)
      if (buf.length >= 4) return String(buf.readUInt32LE(0))
    } catch {
      // Fall back to null HWND in helper.
    }
    return ""
  }

  const getHost = () => {
    if (!host) {
      const { createSecurityKeyHost } = options.nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/security-key-host.cjs")
          : resolve(
              options.desktopMainDir,
              "../../desktop/runtime/security-key-host.cjs"
            )
      ) as { createSecurityKeyHost(opts: unknown): SecurityKeyHost }

      host = createSecurityKeyHost({
        userDataDir: app.getPath("userData"),
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
        allowLocal: !app.isPackaged,
        emit,
        onPrompt,
        async confirmVault({
          operation,
          origin,
          rpId,
          signal,
        }: {
          operation: "get" | "create"
          origin: string
          rpId: string
          signal: AbortSignal
        }) {
          const win = BrowserWindow.getFocusedWindow()
          if (
            !win ||
            win.isDestroyed() ||
            !options.isAppContents(win.webContents) ||
            signal.aborted
          )
            return false
          const create = operation === "create"
          const result = await dialog.showMessageBox(win, {
            type: "question",
            title: "Sovereign Vault",
            message: create
              ? "Save a passkey for this website?"
              : "Sign in with your saved passkey?",
            detail:
              origin +
              "\nPasskey domain: " +
              rpId +
              "\nOnly approve if you started this request in your cloud browser.",
            buttons: ["Cancel", create ? "Save passkey" : "Sign in"],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
            signal,
          })
          return !signal.aborted && result.response === 1
        },
        getParentWindowHandle,
        logError: options.logError,
      })
    }
    return host
  }

  ipcMain.handle(
    SECURITY_KEY_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closing || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        return await getHost().handle(operation, ...args)
      } catch (error) {
        options.logError("Security key bridge operation failed", error)
        return { ok: false, code: "security-key-failed" }
      }
    }
  )

  powerMonitor.on("suspend", () => {
    host?.stopForSuspend()
  })

  powerMonitor.on("resume", () => {
    if (!closing) {
      void host?.resumeFromSuspend().catch((error) => {
        options.logError("Security key bridge failed to resume", error)
      })
    }
  })

  let drained = false
  app.on("before-quit", (event) => {
    if (!host) {
      if (closing && !drained) event.preventDefault()
      return
    }
    event.preventDefault()
    const current = host
    host = undefined
    closing ??= current
      .close()
      .catch((error) =>
        options.logError("Security key bridge did not stop", error)
      )
      .finally(() => {
        drained = true
        setImmediate(() => app.quit())
      })
  })
}
