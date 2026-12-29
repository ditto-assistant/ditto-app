import { BrowserWindow } from "electron"
import type { WebContents } from "electron"

const launcherContents = new WeakSet<WebContents>()

export function markLauncherWindow(window: BrowserWindow): void {
  launcherContents.add(window.webContents)
}

/**
 * Ditto's open windows without the launcher. The launcher stays loaded while
 * hidden, so it must not count as "Ditto has a window" or own a dialog.
 */
export function openDittoWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) =>
      !window.isDestroyed() && !launcherContents.has(window.webContents)
  )
}
