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

/** The window a dialog belongs to: the focused one, unless it's the launcher. */
export function dialogParentWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  const windows = openDittoWindows()
  return windows.find((window) => window === focused) ?? windows[0] ?? null
}
