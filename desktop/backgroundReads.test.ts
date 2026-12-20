import { EventEmitter } from "node:events"
import type { BrowserWindow } from "electron"
import { expect, it, vi } from "vitest"
import {
  backgroundReaders,
  hiddenReaders,
  keepReaderWindow,
} from "./backgroundReads"
function fixture() {
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  })
  const win = Object.assign(new EventEmitter(), {
    webContents,
    hide: vi.fn(),
    destroy: vi.fn(),
    isVisible: () => false,
    isDestroyed: () => false,
  }) as unknown as BrowserWindow
  const preventDefault = vi.fn()
  let quitting = false
  keepReaderWindow(win, () => quitting)
  backgroundReaders.add(win.webContents)
  return {
    win,
    webContents,
    preventDefault,
    quit: () => {
      quitting = true
    },
    close: () => win.emit("close", { preventDefault }),
  }
}
it("hides on close while armed but allows quit", () => {
  const f = fixture()
  f.close()
  expect(f.win.hide).toHaveBeenCalledOnce()
  f.quit()
  f.close()
  expect(f.preventDefault).toHaveBeenCalledOnce()
})
it("resets after full navigation", () => {
  const f = fixture()
  f.webContents.emit("did-navigate")
  f.close()
  expect(f.preventDefault).not.toHaveBeenCalled()
})
it("discards a hidden crashed renderer", () => {
  const f = fixture()
  f.close()
  f.webContents.emit("render-process-gone")
  expect(f.win.destroy).toHaveBeenCalledOnce()
  expect(hiddenReaders.has(f.win)).toBe(false)
})
