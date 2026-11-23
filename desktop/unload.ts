import type { App, BrowserWindow, MessageBoxSyncOptions } from "electron"

export function installDesktopUnloadConfirmation(
  window: BrowserWindow,
  confirm: (window: BrowserWindow, options: MessageBoxSyncOptions) => number
) {
  window.webContents.on("will-prevent-unload", (event) => {
    if (window.isDestroyed()) return
    const choice = confirm(window, {
      type: "question",
      title: "Leave Ditto?",
      message: "Leave this page?",
      detail: "You may have unsaved changes or an active call.",
      buttons: ["Stay", "Leave"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    // This event is inverted: preventDefault allows the renderer to unload.
    if (choice === 1) event.preventDefault()
  })
}

export function installDesktopQuitDrain(
  app: Pick<App, "on" | "quit">,
  options: {
    hasRuntime: () => boolean
    onStart: () => void
    drain: () => Promise<void>
    onError: (error: unknown) => void
  }
) {
  let draining = false
  let drained = false
  // will-quit runs after every window has accepted closing. before-quit would
  // stop ongoing work even when a guarded window subsequently chooses Stay.
  app.on("will-quit", (event) => {
    if (drained || (!draining && !options.hasRuntime())) return
    event.preventDefault()
    if (draining) return
    draining = true
    options.onStart()
    void options
      .drain()
      .catch(options.onError)
      .finally(() => {
        drained = true
        setImmediate(() => app.quit())
      })
  })
}
