import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  powerMonitor,
  screen,
  systemPreferences,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { join, resolve } from "node:path"

export const COMPUTER_RELAY_CHANNEL = "desktop:computer-relay"
export const COMPUTER_RELAY_EVENT_CHANNEL = "desktop:computer-relay-event"

export interface LiveViewIndicatorState {
  active: boolean
  streamCount: number
  controlState: "agent" | "human" | "paused"
  viewerLabel: string
}

export interface LiveViewPermissionLapse {
  screenRecording: boolean
  accessibility: boolean
  checkedAt: string
  code: string
}

interface ComputerRelayHost {
  handle(operation: unknown, ...args: unknown[]): Promise<unknown>
  status(): unknown
  callControlEndpoint(
    action: "take-over" | "hand-back" | "resume",
    params?: { reason?: string; note?: string }
  ): Promise<{
    ok: boolean
    localOnly?: boolean
    code?: string
    error?: string
    state?: "agent" | "human" | "paused"
  }>
  stop(reason?: string): void
  relink(): Promise<unknown>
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
  getBrowserDriver?: () => unknown
  /** Video Studio (video_* tools over the same relay). */
  getVideoService?: () => unknown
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
  onPermissionLapse?: (lapse: LiveViewPermissionLapse) => void
  onLiveViewIndicator?: (indicator: LiveViewIndicatorState) => void
  onRelayStatus?: (status: { connected: boolean; computerId: string }) => void
}

export interface ComputerRelayHandle {
  stop(reason?: string): void
  /** Links again with the last credentials when the relay is down. */
  relink(): Promise<unknown>
  callControlAction(
    action: "take-over" | "hand-back" | "resume",
    params?: { reason?: string; note?: string }
  ): Promise<{
    ok: boolean
    localOnly?: boolean
    code?: string
    error?: string
    state?: "agent" | "human" | "paused"
  }>
}

// Device-bound outbound computer RPC relay for Ditto Desktop (DITTO-3257).
// All handshake, framing, and local-STOP enforcement live in
// desktop/runtime/src/computer-relay.cjs and desktop/runtime/computer-relay-host.cjs.
export function registerComputerRelay(
  options: ComputerRelayOptions
): ComputerRelayHandle {
  let host: ComputerRelayHost | undefined
  let closing: Promise<void> | undefined

  // Returns how many app renderers received the event, so the host can skip
  // waiting for a token answer when no renderer is there to give one.
  const emit = (status: unknown): number => {
    if (status && typeof status === "object") {
      const st = status as { connected?: unknown; computerId?: unknown }
      try {
        options.onRelayStatus?.({
          connected: st.connected === true,
          computerId: typeof st.computerId === "string" ? st.computerId : "",
        })
      } catch (error) {
        options.logError("Computer relay status listener failed", error)
      }
    }
    let delivered = 0
    for (const window of BrowserWindow.getAllWindows()) {
      if (
        !window.isDestroyed() &&
        !window.webContents.isDestroyed() &&
        options.isAppContents(window.webContents)
      ) {
        window.webContents.send(COMPUTER_RELAY_EVENT_CHANNEL, status)
        delivered += 1
      }
    }
    return delivered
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
      const captureScreen = async (opts: {
        maxWidth?: number
        maxHeight?: number
        quality?: number
      }) => {
        const primary = screen.getPrimaryDisplay()
        const maxWidth = Math.max(320, Math.min(2560, opts.maxWidth ?? 1280))
        const maxHeight = Math.max(320, Math.min(2560, opts.maxHeight ?? 800))
        const quality = Math.max(30, Math.min(90, opts.quality ?? 70))
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: maxWidth, height: maxHeight },
        })
        const primaryId = primary ? String(primary.id) : ""
        const matchedSource =
          (primaryId
            ? sources.find((s) => String(s.display_id ?? "") === primaryId)
            : undefined) ?? sources[0]
        if (!matchedSource || matchedSource.thumbnail.isEmpty()) return null
        const size = matchedSource.thumbnail.getSize()
        if (!size.width || !size.height) return null
        const jpeg = matchedSource.thumbnail.toJPEG(quality)
        if (!jpeg || jpeg.length === 0) return null
        const matchedDisplay =
          screen
            .getAllDisplays()
            .find(
              (d) => String(d.id) === String(matchedSource.display_id ?? "")
            ) ?? primary
        return {
          mimeType: "image/jpeg",
          data: jpeg.toString("base64"),
          width: size.width,
          height: size.height,
          scaleFactor: matchedDisplay?.scaleFactor ?? 1,
        }
      }
      const getScreenPermissionStatus = () => {
        if (process.platform !== "darwin") return "granted"
        try {
          return systemPreferences.getMediaAccessStatus("screen")
        } catch {
          return "unknown"
        }
      }
      const getAccessibilityStatus = () => {
        if (process.platform !== "darwin") return true
        try {
          return systemPreferences.isTrustedAccessibilityClient(false)
        } catch {
          return true
        }
      }
      const getSystemIdleTime = () => {
        try {
          return powerMonitor.getSystemIdleTime()
        } catch {
          return null
        }
      }

      host = createComputerRelayHost({
        userDataDir: app.getPath("userData"),
        allowLocal: !app.isPackaged,
        getComputerService: options.getComputerService,
        getBrowserDriver: options.getBrowserDriver,
        getVideoService: options.getVideoService,
        emit,
        logError: options.logError,
        getDeviceIdentity: options.getDeviceIdentity,
        signChallenge: options.signChallenge,
        onRevoked: options.onRevoked,
        captureScreen,
        getScreenPermissionStatus,
        getAccessibilityStatus,
        getSystemIdleTime,
        onPermissionLapse: options.onPermissionLapse,
        onLiveViewIndicator: options.onLiveViewIndicator,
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
    async relink() {
      if (closing || !host) return undefined
      return host.relink()
    },
    async callControlAction(action, params) {
      if (closing || !host) {
        const svc = options.getComputerService() as {
          localPolicy?: { status?: () => { localStopped?: boolean } }
        } | null
        const locallyStopped =
          svc?.localPolicy?.status?.()?.localStopped === true
        return {
          ok: false,
          localOnly: true,
          code: "relay_disconnected",
          error: "Computer relay is not connected.",
          state: locallyStopped
            ? "paused"
            : action === "take-over"
              ? "human"
              : "agent",
        }
      }
      return host.callControlEndpoint(action, params)
    },
  }
}
