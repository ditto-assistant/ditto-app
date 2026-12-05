import { app, BrowserWindow, ipcMain, powerMonitor } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { join, resolve } from "node:path"

export const COMPUTER_RELAY_CHANNEL = "desktop:computer-relay"
export const COMPUTER_RELAY_EVENT_CHANNEL = "desktop:computer-relay-event"

interface ComputerRelayHost {
  handle(operation: unknown, ...args: unknown[]): Promise<unknown>
  stop(reason?: string): void
  stopForSuspend(): void
  resumeAfterSuspend(): Promise<unknown>
  close(): Promise<void>
}

export interface ComputerRelayDeviceIdentity {
  hasKey: boolean
  deviceId: string
  hostId: string | null
  keyAlg: string | null
  publicKey: string | null
}

interface ComputerRelayOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  getComputerService: () => unknown
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
  getDeviceIdentity?: (
    uid: string
  ) =>
    | ComputerRelayDeviceIdentity
    | null
    | Promise<ComputerRelayDeviceIdentity | null>
  signChallenge?: (
    uid: string,
    challenge: string
  ) => string | null | Promise<string | null>
  onRevoked?: (uid: string) => void
}

export interface ComputerRelayHandle {
  stop(reason?: string): void
}

// Device-bound outbound computer RPC relay for Ditto Desktop (DITTO-3257).
// All handshake, framing, and local-STOP enforcement live in
// desktop/runtime/src/computer-relay.cjs and desktop/runtime/computer-relay-host.cjs.
export function registerComputerRelay(
  options: ComputerRelayOptions
): ComputerRelayHandle {
  let host: ComputerRelayHost | undefined
  let closing: Promise<void> | undefined

  const emit = (status: unknown) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents)) {
        window.webContents.send(COMPUTER_RELAY_EVENT_CHANNEL, status)
      }
    }
  }

  const getHost = () => {
    if (!host) {
      const { createComputerRelayHost } = options.nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/computer-relay-host.cjs")
          : resolve(
              options.desktopMainDir,
              "../../desktop/runtime/computer-relay-host.cjs"
            )
      ) as { createComputerRelayHost(opts: unknown): ComputerRelayHost }
      host = createComputerRelayHost({
        userDataDir: app.getPath("userData"),
        allowLocal: !app.isPackaged,
        getComputerService: options.getComputerService,
        emit,
        logError: options.logError,
        getDeviceIdentity: options.getDeviceIdentity,
        signChallenge: options.signChallenge,
        onRevoked: options.onRevoked,
      })
    }
    return host
  }

  ipcMain.handle(
    COMPUTER_RELAY_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closing || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        return await getHost().handle(operation, ...args)
      } catch (error) {
        options.logError("Computer relay operation failed", error)
        return { ok: false, code: "computer-relay-failed" }
      }
    }
  )

  let screenLocked = false
  powerMonitor.on("suspend", () => {
    host?.stopForSuspend()
  })
  powerMonitor.on("lock-screen", () => {
    screenLocked = true
    host?.stopForSuspend()
  })
  powerMonitor.on("resume", () => {
    if (screenLocked) return
    void host
      ?.resumeAfterSuspend()
      .catch((error) =>
        options.logError("Computer relay did not resume after sleep", error)
      )
  })
  powerMonitor.on("unlock-screen", () => {
    screenLocked = false
    void host
      ?.resumeAfterSuspend()
      .catch((error) =>
        options.logError("Computer relay did not resume after unlock", error)
      )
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
        options.logError("Computer relay did not stop cleanly", error)
      )
      .finally(() => {
        drained = true
        setImmediate(() => app.quit())
      })
  })

  return {
    stop(reason?: string) {
      host?.stop(reason)
    },
  }
}
