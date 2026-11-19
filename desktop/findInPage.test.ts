import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"
import type {
  BrowserWindow,
  IpcMain,
  IpcMainInvokeEvent,
  WebContents,
} from "electron"
import { FIND_PAGE, installDesktopFindInPage } from "./findInPage"
function setup(trusted = true) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const contents = () =>
    Object.assign(new EventEmitter(), {
      findInPage: vi.fn().mockReturnValueOnce(1).mockReturnValueOnce(2),
      stopFindInPage: vi.fn(),
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      getZoomLevel: vi.fn(() => 0.5),
      setZoomLevel: vi.fn(),
    })
  const window = () => {
    const win = Object.assign(new EventEmitter(), {
      webContents: contents(),
      isDestroyed: vi.fn(() => false),
      getContentBounds: () => ({ x: 100, y: 100, width: 1000, height: 600 }),
      setBounds: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
      loadURL: vi.fn(async () => {}),
      close: vi.fn(),
    })
    win.close.mockImplementation(() => {
      win.isDestroyed.mockReturnValue(true)
      win.emit("closed")
    })
    return win
  }
  const parent = window(),
    toolbar = window()
  const createWindow = vi.fn(() => toolbar as unknown as BrowserWindow)
  const find = installDesktopFindInPage({
    ipcMain: {
      handle: (name, callback) => {
        handlers.set(name, callback as never)
      },
    } as Pick<IpcMain, "handle">,
    trustedSender: () => trusted,
    fromContents: () => parent as unknown as BrowserWindow,
    createWindow,
  })
  const call = (channel: string, sender: WebContents, ...args: unknown[]) =>
    handlers.get(channel)!({ sender } as IpcMainInvokeEvent, ...args)
  return {
    find,
    parent,
    toolbar,
    createWindow,
    app: (channel: string, ...args: unknown[]) =>
      call(channel, parent.webContents as unknown as WebContents, ...args),
    child: (channel: string, ...args: unknown[]) =>
      call(channel, toolbar.webContents as unknown as WebContents, ...args),
  }
}
describe("desktop page find", () => {
  it("zooms the app page while its find toolbar owns focus", async () => {
    const x = setup()
    await x.app("desktop:open-find-in-page")
    const toolbar = x.toolbar as unknown as BrowserWindow
    x.find.zoomPage(toolbar, "in")
    expect(x.parent.webContents.setZoomLevel).toHaveBeenLastCalledWith(1)
    x.find.zoomPage(toolbar, "out")
    expect(x.parent.webContents.setZoomLevel).toHaveBeenLastCalledWith(0)
    x.find.zoomPage(toolbar, "reset")
    expect(x.parent.webContents.setZoomLevel).toHaveBeenLastCalledWith(0)
    expect(x.toolbar.webContents.setZoomLevel).not.toHaveBeenCalled()
  })
  it("keeps ordinary window zoom and ignores destroyed targets", () => {
    const x = setup()
    x.find.zoomPage(x.parent as unknown as BrowserWindow, "in")
    expect(x.parent.webContents.setZoomLevel).toHaveBeenCalledWith(1)
    x.parent.isDestroyed.mockReturnValue(true)
    x.find.zoomPage(x.parent as unknown as BrowserWindow, "in")
    x.find.zoomPage(null, "reset")
    expect(x.parent.webContents.setZoomLevel).toHaveBeenCalledOnce()
  })
  it("rejects untrusted renderers and arbitrary search senders", async () => {
    const x = setup(false)
    expect(await x.app("desktop:open-find-in-page")).toEqual({ ok: false })
    expect(x.app("desktop:close-find-in-page")).toEqual({ ok: false })
    expect(x.app("desktop:find-update", "text", true, false)).toEqual({
      ok: false,
    })
    expect(x.createWindow).not.toHaveBeenCalled()
  })
  it("isolates the query UI and streams only current parent results", async () => {
    const x = setup()
    await x.app("desktop:open-find-in-page")
    expect(x.toolbar.loadURL).toHaveBeenCalledWith(
      expect.stringContaining("data:text/html")
    )
    expect(FIND_PAGE).toContain("script-src 'none'")
    expect(
      x.toolbar.webContents.setWindowOpenHandler.mock.calls[0][0]()
    ).toEqual({ action: "deny" })
    expect(x.child("desktop:find-update", "Maya", true, false)).toEqual({
      ok: true,
    })
    expect(x.parent.webContents.findInPage).toHaveBeenCalledWith("Maya", {
      forward: true,
      findNext: true,
    })
    x.parent.webContents.emit(
      "found-in-page",
      {},
      { requestId: 999, matches: 40 }
    )
    expect(x.toolbar.webContents.send).not.toHaveBeenCalledWith(
      "desktop:find-result",
      expect.anything()
    )
    x.parent.webContents.emit(
      "found-in-page",
      {},
      { requestId: 1, matches: 3, activeMatchOrdinal: 1 }
    )
    expect(x.toolbar.webContents.send).toHaveBeenLastCalledWith(
      "desktop:find-result",
      { matches: 3, ordinal: 1, query: "Maya" }
    )
    x.child("desktop:find-update", "Maya", false, true)
    expect(x.parent.webContents.findInPage).toHaveBeenLastCalledWith("Maya", {
      forward: false,
      findNext: false,
    })
    expect(x.child("desktop:find-update", {}, true, false)).toEqual({
      ok: false,
    })
    expect(
      x.child("desktop:find-update", "x".repeat(10001), true, false)
    ).toEqual({ ok: false })
  })
  it("reuses the toolbar, clears empty queries, and closes on navigation", async () => {
    const x = setup()
    await x.app("desktop:open-find-in-page")
    await x.app("desktop:open-find-in-page")
    expect(x.createWindow).toHaveBeenCalledTimes(1)
    x.child("desktop:find-update", "", true, false)
    expect(x.parent.webContents.stopFindInPage).toHaveBeenCalledWith(
      "clearSelection"
    )
    x.parent.webContents.emit("did-navigate-in-page")
    expect(x.toolbar.close).toHaveBeenCalled()
    expect(x.parent.focus).not.toHaveBeenCalled()
    expect(x.parent.listenerCount("move")).toBe(0)
    expect(x.parent.listenerCount("resize")).toBe(0)
  })
  it("forwards app commands from the toolbar and rejects other commands", async () => {
    const x = setup()
    await x.app("desktop:open-find-in-page")
    expect(x.child("desktop:find-command", "unknown")).toEqual({ ok: false })
    expect(x.child("desktop:find-command", "settings")).toEqual({ ok: true })
    expect(x.parent.webContents.send).toHaveBeenCalledWith(
      "desktop:command",
      "settings"
    )
    expect(x.parent.focus).toHaveBeenCalled()
  })
})
