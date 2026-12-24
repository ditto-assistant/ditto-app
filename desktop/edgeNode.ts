import { app, BrowserWindow, ipcMain } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"

export const EDGE_NODE_CHANNEL = "desktop:edge-node"
export const EDGE_NODE_EVENT_CHANNEL = "desktop:edge-node-event"
export const DEFAULT_EDGE_API_BASE = "https://platform-api.heyditto.ai"
// The opt-in's file under userData; runtime/edge-node.cjs SETTINGS_FILE.
export const EDGE_NODE_SETTINGS_FILE = "edge-node.json"
// What the host reports before anyone turned the node on.
export const EDGE_NODE_OFF_STATUS = Object.freeze({
  enabled: false,
  state: "off",
  nodeId: null,
  heldObjects: 0,
  heldBytes: 0,
  quotaBytes: 2 * 1024 ** 3,
  lastPollAt: null,
  nextAttemptAt: null,
})

interface EdgeNodeHost {
  handle(operation: unknown, ...args: unknown[]): Promise<unknown>
  start(): Promise<unknown>
  close(): Promise<void>
}

interface EdgeNodeOptions {
  desktopMainDir: string
  nativeRequire: (id: string) => unknown
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
}

/**
 * Platform's origin for the Edge node. An override may name another Ditto
 * HTTPS host; plain loopback is accepted only in an unpackaged development
 * build, for a local Platform.
 */
export function resolveEdgeApiBase(
  override: string | undefined,
  allowLoopback: boolean
): string {
  if (!override) return DEFAULT_EDGE_API_BASE
  let url: URL
  try {
    url = new URL(override)
  } catch {
    return DEFAULT_EDGE_API_BASE
  }
  const loopback =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" ||
      url.hostname === "localhost" ||
      url.hostname === "[::1]")
  const ditto =
    url.protocol === "https:" &&
    (url.hostname === "heyditto.ai" || url.hostname.endsWith(".heyditto.ai"))
  if (url.username || url.password || !(ditto || (loopback && allowLoopback)))
    return DEFAULT_EDGE_API_BASE
  return url.origin
}

// Ditto Edge, the opt-in shadow storage node (SN-481). All policy lives in
// desktop/runtime/edge-node.cjs; this only binds it to Electron. The loop runs
// in the main process and makes outbound HTTPS requests to Platform only.
export function registerEdgeNode(options: EdgeNodeOptions): void {
  let host: EdgeNodeHost | undefined
  let closing: Promise<void> | undefined

  const emit = (status: unknown) => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed() && options.isAppContents(window.webContents))
        window.webContents.send(EDGE_NODE_EVENT_CHANNEL, status)
  }

  const getHost = () => {
    if (!host) {
      const { createEdgeNodeHost } = options.nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/edge-node.cjs")
          : resolve(
              options.desktopMainDir,
              "../../desktop/runtime/edge-node.cjs"
            )
      ) as { createEdgeNodeHost(options: unknown): EdgeNodeHost }
      host = createEdgeNodeHost({
        userDataDir: app.getPath("userData"),
        apiBase: resolveEdgeApiBase(
          process.env.DITTO_DESKTOP_EDGE_API_BASE,
          !app.isPackaged
        ),
        version: app.getVersion(),
        emit,
        logError: options.logError,
      })
    }
    return host
  }

  // Whether this computer's node was ever turned on (or off) here.
  const touched = () =>
    existsSync(join(app.getPath("userData"), EDGE_NODE_SETTINGS_FILE))

  ipcMain.handle(
    EDGE_NODE_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closing || !options.trustedSender(event))
        return { ok: false, code: "unauthorized" }
      // Reading the status of a node nobody turned on loads nothing.
      if (!host && operation === "status" && !touched())
        return { ok: true, value: EDGE_NODE_OFF_STATUS }
      try {
        return await getHost().handle(operation, ...args)
      } catch (error) {
        options.logError("Ditto Edge operation failed", error)
        return { ok: false, code: "edge-node-failed" }
      }
    }
  )

  // A node that was ever turned on resumes (or finishes turning off) on
  // launch. Nothing loads for anyone who never touched the setting.
  void app
    .whenReady()
    .then(() => {
      if (!closing && touched()) return getHost().start()
    })
    .catch((error) => options.logError("Ditto Edge could not start", error))

  let drained = false
  app.on("before-quit", (event) => {
    if (!host) {
      // Another module's drain can ask to quit while this one still runs.
      if (closing && !drained) event.preventDefault()
      return
    }
    event.preventDefault()
    const current = host
    host = undefined
    // A quit requested while this before-quit is still unwinding is dropped,
    // so ask again on the next turn of the event loop.
    closing ??= current
      .close()
      .catch((error) => options.logError("Ditto Edge did not stop", error))
      .finally(() => {
        drained = true
        setImmediate(() => app.quit())
      })
  })
}
