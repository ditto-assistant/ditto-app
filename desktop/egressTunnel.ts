import { app, BrowserWindow, ipcMain, powerMonitor, screen } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import os from "node:os"
import { join, resolve } from "node:path"

export const EGRESS_TUNNEL_CHANNEL = "desktop:egress-tunnel"
export const EGRESS_TUNNEL_EVENT_CHANNEL = "desktop:egress-tunnel-event"

interface EgressTunnelHost {
  handle(operation: unknown, ...args: unknown[]): Promise<unknown>
  stopForSuspend(): void
  resumeAfterSuspend(): Promise<unknown>
  refreshEnv(): unknown
  close(): Promise<void>
}

interface EgressTunnelOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
  signChallenge?: (
    uid: string,
    challenge: string
  ) => string | null | Promise<string | null>
  onRevoked?: (uid: string) => void
}

function readPrimaryDisplayMetrics(): Record<string, number> {
  try {
    const primary = screen.getPrimaryDisplay?.()
    if (!primary) return {}
    const out: Record<string, number> = {}
    if (primary.size?.width) out.screenWidth = primary.size.width
    if (primary.size?.height) out.screenHeight = primary.size.height
    if (primary.workAreaSize?.width) out.availWidth = primary.workAreaSize.width
    if (primary.workAreaSize?.height) {
      out.availHeight = primary.workAreaSize.height
    }
    if (primary.scaleFactor) out.devicePixelRatio = primary.scaleFactor
    if (primary.colorDepth) out.colorDepth = primary.colorDepth
    return out
  } catch {
    return {}
  }
}

// Residential egress tunnel for cloud computer_browser sessions. All network
// policy and SSRF enforcement lives in desktop/runtime/src/egress-policy.cjs
// and desktop/runtime/egress-tunnel-host.cjs; this only binds it to Electron.
export function registerEgressTunnel(options: EgressTunnelOptions): void {
  let host: EgressTunnelHost | undefined
  let closing: Promise<void> | undefined

  const emit = (status: unknown) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents)) {
        window.webContents.send(EGRESS_TUNNEL_EVENT_CHANNEL, status)
      }
    }
  }

  const getHost = () => {
    if (!host) {
      const { createEgressTunnelHost } = options.nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/egress-tunnel-host.cjs")
          : resolve(
              options.desktopMainDir,
              "../../desktop/runtime/egress-tunnel-host.cjs"
            )
      ) as { createEgressTunnelHost(opts: unknown): EgressTunnelHost }
      const { collectBrowserEnvironment } = options.nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/src/egress-env.cjs")
          : resolve(
              options.desktopMainDir,
              "../../desktop/runtime/src/egress-env.cjs"
            )
      ) as { collectBrowserEnvironment(overrides?: unknown): unknown }

      host = createEgressTunnelHost({
        userDataDir: app.getPath("userData"),
        allowLocal: !app.isPackaged,
        emit,
        logError: options.logError,
        signChallenge: options.signChallenge,
        onRevoked: options.onRevoked,
        getEnv: () =>
          collectBrowserEnvironment({
            locale: app.getLocale?.(),
            preferredLanguages: app.getPreferredSystemLanguages?.(),
            hardwareConcurrency: os.cpus?.()?.length,
            ...readPrimaryDisplayMetrics(),
          }),
      })
    }
    return host
  }

  ipcMain.handle(
    EGRESS_TUNNEL_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closing || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        return await getHost().handle(operation, ...args)
      } catch (error) {
        options.logError("Residential egress operation failed", error)
        return { ok: false, code: "egress-tunnel-failed" }
      }
    }
  )

  // Drop the tunnel immediately on system sleep so the cloud browser switches
  // cleanly to fallback instead of waiting on a stalled home NAT socket, and
  // reconnect promptly on wake so residential egress recovers right away.
  powerMonitor.on("suspend", () => {
    host?.stopForSuspend()
  })
  powerMonitor.on("resume", () => {
    void host
      ?.resumeAfterSuspend()
      .catch((error) =>
        options.logError(
          "Residential egress tunnel did not resume after sleep",
          error
        )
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
        options.logError("Residential egress tunnel did not stop", error)
      )
      .finally(() => {
        drained = true
        setImmediate(() => app.quit())
      })
  })
}
