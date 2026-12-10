import type { BrowserWindow } from "electron"

export type RestartCloseResult = "closed" | "declined" | "timeout"

/**
 * Closes every window before an update restart, so a page's `beforeunload`
 * guard (an active call, an unsaved file, a draft that exists only in memory)
 * is asked about instead of silently cancelling the close. Electron cancels a
 * guarded close without a dialog, which left Restart now looking dead
 * (FB-136): the update quit waits for every window to close, and none did.
 *
 * `confirm` is asked once per attempt, synchronously, inside Electron's
 * `will-prevent-unload`; true unloads anyway. `onAllClosed` runs synchronously
 * in the last window's `closed` event, which Electron emits before
 * `window-all-closed`, so the restart starts before anything else can quit
 * the app without it.
 */
export function closeWindowsForRestart(options: {
  windows: BrowserWindow[]
  confirm: (window: BrowserWindow) => boolean
  onAllClosed: () => void
  timeoutMs?: number
}): Promise<RestartCloseResult> {
  const timeoutMs = options.timeoutMs ?? 10_000
  const open = options.windows.filter((window) => !window.isDestroyed())
  if (open.length === 0) {
    try {
      options.onAllClosed()
    } catch (error) {
      return Promise.reject(error)
    }
    return Promise.resolve("closed")
  }
  return new Promise<RestartCloseResult>((resolve, reject) => {
    const remaining = new Set(open)
    const cleanups: Array<() => void> = []
    let consent: boolean | undefined
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (result: RestartCloseResult | Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      for (const cleanup of cleanups) cleanup()
      if (result instanceof Error) reject(result)
      else resolve(result)
    }
    // Restarted after the consent dialog: it blocks the main process, and its
    // time is the person's, not the close's.
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => finish("timeout"), timeoutMs)
    }

    for (const window of open) {
      const contents = window.webContents
      const onClosed = () => {
        remaining.delete(window)
        if (remaining.size > 0 || settled) return
        try {
          options.onAllClosed()
        } catch (error) {
          finish(error instanceof Error ? error : new Error("Restart failed"))
          return
        }
        finish("closed")
      }
      const onPreventUnload = (event: Electron.Event) => {
        if (settled) return
        if (consent === undefined) {
          consent = options.confirm(window)
          arm()
        }
        if (consent) event.preventDefault()
        else finish("declined")
      }
      window.once("closed", onClosed)
      contents.on("will-prevent-unload", onPreventUnload)
      cleanups.push(() => {
        window.removeListener("closed", onClosed)
        if (!contents.isDestroyed())
          contents.removeListener("will-prevent-unload", onPreventUnload)
      })
    }

    arm()
    for (const window of open) {
      if (!window.isDestroyed()) window.close()
    }
  })
}
