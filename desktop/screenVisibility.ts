import type { IpcMain, IpcMainInvokeEvent, WebContents } from "electron"

export const SCREEN_VISIBILITY_CHANNEL = "desktop:screen-visibility"
export const SCREEN_VISIBILITY_EVENT_CHANNEL = "desktop:screen-visibility-event"

export interface DesktopScreenVisibilitySnapshot {
  visible: boolean
  source: "electron_power_monitor"
  locked: boolean
  suspended: boolean
  observedAtMs: number
}

export interface PowerMonitorLike {
  on(event: string, listener: () => void): unknown
  off?(event: string, listener: () => void): unknown
  removeListener?(event: string, listener: () => void): unknown
  getSystemIdleState?(idleThreshold: number): string
}

export interface DesktopScreenVisibilityTracker {
  snapshot(): DesktopScreenVisibilitySnapshot
  subscribe(
    listener: (snapshot: DesktopScreenVisibilitySnapshot) => void
  ): () => void
  dispose(): void
}

/**
 * Tracks whether the desktop screen is visibly on and unlocked using Electron's
 * powerMonitor events. Because Ditto Desktop can run a floating Live overlay
 * outside the main BrowserWindow, powerMonitor (awake + unlocked) is the
 * authoritative screen-on signal across macOS, Windows, and Linux.
 */
export function createDesktopScreenVisibilityTracker(
  monitor: PowerMonitorLike,
  now: () => number = Date.now
): DesktopScreenVisibilityTracker {
  let locked = false
  let suspended = false
  let shuttingDown = false
  const listeners = new Set<
    (snapshot: DesktopScreenVisibilitySnapshot) => void
  >()

  try {
    if (typeof monitor.getSystemIdleState === "function") {
      locked = monitor.getSystemIdleState(1) === "locked"
    }
  } catch {
    // Fail closed if the OS idle state cannot be queried.
    locked = true
  }

  function snapshot(): DesktopScreenVisibilitySnapshot {
    return {
      visible: !locked && !suspended && !shuttingDown,
      source: "electron_power_monitor",
      locked,
      suspended,
      observedAtMs: now(),
    }
  }

  function emit(): void {
    const next = snapshot()
    for (const listener of listeners) {
      try {
        listener(next)
      } catch {
        // One failing listener must not block other subscribers.
      }
    }
  }

  const onLockScreen = () => {
    locked = true
    emit()
  }
  const onUnlockScreen = () => {
    locked = false
    emit()
  }
  const onSuspend = () => {
    suspended = true
    emit()
  }
  const onResume = () => {
    suspended = false
    // Re-check lock state on wake: resuming from sleep often lands on the lock screen.
    try {
      if (typeof monitor.getSystemIdleState === "function") {
        locked = monitor.getSystemIdleState(1) === "locked"
      }
    } catch {
      locked = true
    }
    emit()
  }
  const onShutdown = () => {
    shuttingDown = true
    emit()
  }

  monitor.on("lock-screen", onLockScreen)
  monitor.on("unlock-screen", onUnlockScreen)
  monitor.on("suspend", onSuspend)
  monitor.on("resume", onResume)
  monitor.on("shutdown", onShutdown)

  const detach = (event: string, listener: () => void) => {
    if (typeof monitor.off === "function") {
      monitor.off(event, listener)
    } else if (typeof monitor.removeListener === "function") {
      monitor.removeListener(event, listener)
    }
  }

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      detach("lock-screen", onLockScreen)
      detach("unlock-screen", onUnlockScreen)
      detach("suspend", onSuspend)
      detach("resume", onResume)
      detach("shutdown", onShutdown)
      listeners.clear()
    },
  }
}

export function registerScreenVisibility(options: {
  ipcMain: Pick<IpcMain, "handle">
  powerMonitor: PowerMonitorLike
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  getWebContents: () => Iterable<WebContents>
  now?: () => number
}): DesktopScreenVisibilityTracker {
  const tracker = createDesktopScreenVisibilityTracker(
    options.powerMonitor,
    options.now
  )

  tracker.subscribe((next) => {
    for (const contents of options.getWebContents()) {
      if (!contents.isDestroyed()) {
        contents.send(SCREEN_VISIBILITY_EVENT_CHANNEL, next)
      }
    }
  })

  options.ipcMain.handle(
    SCREEN_VISIBILITY_CHANNEL,
    (event, method: unknown) => {
      if (!options.trustedSender(event)) {
        return { ok: false, code: "untrusted_sender" }
      }
      if (method !== "status") {
        return { ok: false, code: "unknown_method" }
      }
      return { ok: true, value: tracker.snapshot() }
    }
  )

  return tracker
}
