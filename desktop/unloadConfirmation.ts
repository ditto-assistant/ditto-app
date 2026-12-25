import type { BrowserWindow, MessageBoxSyncOptions } from "electron"

/**
 * Asks before a window with a `beforeunload` guard (an active call, a file
 * being edited, a draft that exists only in memory) closes, quits or reloads.
 * Electron shows no dialog of its own: it cancels the unload silently, so the
 * close button and Quit look dead.
 *
 * `isHandledElsewhere` skips the question while the update restart is closing
 * this window. It asks its own question, or none at all when it runs unattended.
 */
export function installUnloadConfirmation(
  window: BrowserWindow,
  options: {
    confirm: (window: BrowserWindow, options: MessageBoxSyncOptions) => number
    isHandledElsewhere: (window: BrowserWindow) => boolean
  }
): void {
  window.webContents.on("will-prevent-unload", (event) => {
    if (window.isDestroyed() || options.isHandledElsewhere(window)) return
    const choice = options.confirm(window, {
      type: "warning",
      message: "Leave this page?",
      detail:
        "Something in Ditto isn’t saved yet, like an active call, a file you’re editing or a draft. Leaving now may lose it.",
      buttons: ["Stay", "Leave Anyway"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    // This event is inverted: preventDefault lets the page unload.
    if (choice === 1) event.preventDefault()
  })
}
