import type { BrowserWindow, WebContents } from "electron"
export const hiddenReaders = new WeakSet<BrowserWindow>()
export const backgroundReaders = new WeakSet<WebContents>()
export function keepReaderWindow(win: BrowserWindow, quitting: () => boolean) {
  const contents = win.webContents
  const reset = () => {
    backgroundReaders.delete(contents)
  }
  contents.on("did-navigate", reset)
  contents.on("render-process-gone", () => {
    reset()
    if (hiddenReaders.delete(win) && !win.isDestroyed() && !win.isVisible())
      win.destroy()
  })
  win.on("show", () => {
    hiddenReaders.delete(win)
  })
  win.on("close", (event) => {
    if (
      !quitting() &&
      backgroundReaders.has(contents) &&
      !contents.isDestroyed()
    ) {
      event.preventDefault()
      hiddenReaders.add(win)
      win.hide()
    }
  })
}
