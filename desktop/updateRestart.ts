import type { BrowserWindow } from "electron"

export type RestartCloseResult = "closed" | "declined" | "timeout"

const restartingWindows = new WeakSet<BrowserWindow>()

/** Whether an update restart is closing this window and owns its guard. */
export function isClosingForRestart(window: BrowserWindow): boolean {
  return restartingWindows.has(window)
}

/**
 * Closes every window before an update restart, so a page's `beforeunload`
 * guard (an active call, an unsaved file, a draft that exists only in memory)
 * is asked about instead of silently cancelling the close. Electron cancels a
 * guarded close without a dialog, which left Restart now looking dead
 * (FB-136): the update quit waits for every window to close, and none did.
 *
 * Windows close one after another, in the order given (put the windows that
 * can hold guarded work first), so a Cancel stops the attempt before any
 * later window closes. `confirm` is asked once per attempt, synchronously, inside Electron's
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
    for (const window of open) {
      restartingWindows.add(window)
      // After the event that settled this attempt, so that a listener running
      // later in the same event still sees the restart as the owner.
      cleanups.push(() =>
        queueMicrotask(() => restartingWindows.delete(window))
      )
    }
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

    // One window at a time: a guarded window that is declined stops the
    // attempt before any window after it closes.
    const closeNext = (index: number): void => {
      if (settled) return
      const window = open[index]
      if (!window) return
      if (window.isDestroyed()) {
        remaining.delete(window)
        if (remaining.size === 0) allClosed()
        else closeNext(index + 1)
        return
      }
      const contents = window.webContents
      const onClosed = () => {
        remaining.delete(window)
        if (settled) return
        if (remaining.size === 0) allClosed()
        else closeNext(index + 1)
      }
      const onPreventUnload = (event: Electron.Event) => {
        if (settled) return
        if (consent === undefined) {
          try {
            consent = options.confirm(window)
          } catch (error) {
            finish(error instanceof Error ? error : new Error("Restart failed"))
            return
          }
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
      window.close()
    }
    const allClosed = () => {
      try {
        options.onAllClosed()
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Restart failed"))
        return
      }
      finish("closed")
    }

    arm()
    closeNext(0)
  })
}
