import type {
  BrowserWindow,
  IpcMain,
  IpcMainInvokeEvent,
  Result,
  WebContents,
} from "electron"
import type { DesktopZoomCommand } from "./menu"

export const FIND_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'"><style>
:root{color-scheme:light dark;font:13px system-ui}body{margin:0;padding:8px;display:flex;align-items:center;gap:4px;background:Canvas;color:CanvasText}input{min-width:0;flex:1;height:30px;padding:0 6px;font:inherit}button{width:30px;height:30px;font:inherit}#status{min-width:48px;text-align:center;font-size:12px}
</style></head><body role="search" aria-label="Find in page"><input id="query" aria-label="Find in page" placeholder="Find in page" autocomplete="off"><span id="status" role="status" aria-live="polite"></span><button id="previous" aria-label="Previous match" disabled>↑</button><button id="next" aria-label="Next match" disabled>↓</button><button id="close" aria-label="Close find">×</button></body></html>`

interface FindState {
  parent: BrowserWindow
  window: BrowserWindow | null
  query: string
  restoreFocus: boolean
  requestId?: number
}

export function installDesktopFindInPage(options: {
  ipcMain: Pick<IpcMain, "handle">
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  fromContents: (contents: WebContents) => BrowserWindow | null
  createWindow: (parent: BrowserWindow) => BrowserWindow
}) {
  const states = new WeakMap<BrowserWindow, FindState>()
  const toolbars = new WeakMap<WebContents, FindState>()
  const close = (state: FindState, keepSelection = false) => {
    state.requestId = undefined
    state.restoreFocus = keepSelection
    if (!keepSelection) state.query = ""
    if (!state.parent.isDestroyed()) {
      state.parent.webContents.stopFindInPage(
        keepSelection ? "keepSelection" : "clearSelection"
      )
    }
    if (state.window && !state.window.isDestroyed()) state.window.close()
  }
  options.ipcMain.handle("desktop:open-find-in-page", async (event) => {
    if (!options.trustedSender(event)) return { ok: false }
    const parent = options.fromContents(event.sender)
    if (!parent) return { ok: false }
    let state = states.get(parent)
    if (!state) {
      state = { parent, window: null, query: "", restoreFocus: true }
      states.set(parent, state)
      const current = state
      parent.webContents.on("found-in-page", (_event, result: Result) => {
        if (
          result.requestId === current.requestId &&
          current.window &&
          !current.window.isDestroyed()
        ) {
          current.window.webContents.send("desktop:find-result", {
            matches: result.matches,
            ordinal: result.activeMatchOrdinal,
            query: current.query,
          })
        }
      })
      parent.webContents.on("did-navigate-in-page", () => close(current))
      parent.webContents.on("did-navigate", () => close(current))
      parent.on("closed", () => close(current))
    }
    state.restoreFocus = true
    if (state.window && !state.window.isDestroyed()) {
      state.window.show()
      state.window.focus()
      state.window.webContents.send("desktop:find-init", state.query)
      return { ok: true }
    }
    const toolbar = options.createWindow(parent)
    const current = state
    state.window = toolbar
    const toolbarContents = toolbar.webContents
    toolbars.set(toolbarContents, state)
    const position = () => {
      if (parent.isDestroyed() || toolbar.isDestroyed()) return
      const bounds = parent.getContentBounds()
      toolbar.setBounds({
        x: bounds.x + Math.max(0, bounds.width - 416),
        y: bounds.y + 8,
        width: 400,
        height: 48,
      })
    }
    parent.on("move", position)
    parent.on("resize", position)
    toolbar.on("closed", () => {
      toolbars.delete(toolbarContents)
      current.window = null
      current.requestId = undefined
      parent.removeListener("move", position)
      parent.removeListener("resize", position)
      if (!parent.isDestroyed()) {
        parent.webContents.stopFindInPage(
          current.restoreFocus ? "keepSelection" : "clearSelection"
        )
        if (current.restoreFocus) {
          parent.focus()
          parent.webContents.send("desktop:find-closed")
        }
      }
    })
    toolbar.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    toolbar.webContents.on("will-navigate", (event) => event.preventDefault())
    try {
      position()
      await toolbar.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(FIND_PAGE)}`
      )
      if (toolbar.isDestroyed()) return { ok: false }
      toolbar.show()
      toolbar.focus()
      toolbar.webContents.send("desktop:find-init", state.query)
      return { ok: true }
    } catch {
      close(state)
      return { ok: false }
    }
  })
  options.ipcMain.handle(
    "desktop:find-update",
    (event, text, forward, advance) => {
      const state = toolbars.get(event.sender)
      if (
        !state ||
        state.parent.isDestroyed() ||
        typeof text !== "string" ||
        text.length > 10_000 ||
        typeof forward !== "boolean" ||
        typeof advance !== "boolean"
      )
        return { ok: false }
      state.query = text
      if (!text) {
        state.requestId = undefined
        state.parent.webContents.stopFindInPage("clearSelection")
        event.sender.send("desktop:find-result", {
          matches: 0,
          ordinal: 0,
          query: "",
        })
      } else {
        // Electron's `findNext` starts a new session when true; false advances it.
        state.requestId = state.parent.webContents.findInPage(text, {
          forward,
          findNext: !advance,
        })
      }
      return { ok: true }
    }
  )
  options.ipcMain.handle("desktop:find-command", (event, command) => {
    const state = toolbars.get(event.sender)
    if (!state || !["new-chat", "settings"].includes(command))
      return { ok: false }
    close(state, true)
    state.parent.webContents.send("desktop:command", command)
    return { ok: true }
  })
  options.ipcMain.handle("desktop:close-find-in-page", (event) => {
    const toolbar = toolbars.get(event.sender)
    if (toolbar) {
      close(toolbar, true)
      return { ok: true }
    }
    if (!options.trustedSender(event)) return { ok: false }
    const parent = options.fromContents(event.sender)
    const state = parent && states.get(parent)
    if (state) close(state)
    return { ok: true }
  })
  return {
    zoomPage(window: BrowserWindow | null, command: DesktopZoomCommand) {
      if (!window || window.isDestroyed()) return
      // The find field lives in its own WebContents so its text isn't counted.
      // Page zoom still belongs to the app, while edit commands keep the field.
      const target = toolbars.get(window.webContents)?.parent ?? window
      if (target.isDestroyed()) return
      target.webContents.setZoomLevel(
        command === "reset"
          ? 0
          : target.webContents.getZoomLevel() + (command === "in" ? 0.5 : -0.5)
      )
    },
  }
}
