import type { IpcMain, IpcMainInvokeEvent, WebContents } from "electron"

export const SCREEN_VISIBILITY_CHANNEL = "desktop:screen-visibility"
export const SCREEN_VISIBILITY_EVENT_CHANNEL = "desktop:screen-visibility-event"

export const DESKTOP_RESUME_SETTLE_MS = 1_000

export interface DesktopScreenVisibilitySnapshot {
  visible: boolean
  source: "electron_power_monitor"
  locked: boolean
  suspended: boolean
  displayAsleep: boolean
  observedAtMs: number
}

export interface PowerMonitorLike {
  on(event: string, listener: () => void): unknown
  off?(event: string, listener: () => void): unknown
  removeListener?(event: string, listener: () => void): unknown
  getSystemIdleState?(idleThreshold: number): string
}

export interface SystemPreferencesLike {
  subscribeWorkspaceNotification?(event: string, callback: () => void): number
  unsubscribeWorkspaceNotification?(id: number): void
}

export interface DesktopScreenVisibilityTrackerOptions {
  systemPreferences?: SystemPreferencesLike
  now?: () => number
  resumeSettleMs?: number
}

export interface DesktopScreenVisibilityTracker {
  snapshot(): DesktopScreenVisibilitySnapshot
  subscribe(
    listener: (snapshot: DesktopScreenVisibilitySnapshot) => void
  ): () => void
  dispose(): void
}

function queryIdleStateLocked(monitor: PowerMonitorLike): boolean {
  if (typeof monitor.getSystemIdleState !== "function") {
    return false
  }
  try {
    const state = monitor.getSystemIdleState(1)
    // Fail closed on "locked", "unknown", or any unrecognized idle state.
    // "active" and "idle" (no mouse/keyboard input for >=1s while awake and
    // unlocked) are the only states that confirm an unlocked session.
    return state !== "active" && state !== "idle"
  } catch {
    return true
  }
}

/**
 * Tracks whether the desktop screen is visibly on and unlocked using Electron's
 * powerMonitor events plus macOS NSWorkspace display sleep notifications.
 *
 * Fail-closed invariants:
 * - Unknown/locked/error idle states report visible=false.
 * - Display sleep without lock (NSWorkspaceScreensDidSleepNotification on macOS)
 *   reports visible=false immediately.
 * - Fast user switching (user-did-resign-active) reports visible=false.
 * - System resume stays fail-closed for resumeSettleMs before re-querying lock
 *   state so a wake-to-lock-screen window cannot briefly appear unlocked.
 */
export function createDesktopScreenVisibilityTracker(
  monitor: PowerMonitorLike,
  nowOrOptions: (() => number) | DesktopScreenVisibilityTrackerOptions = {}
): DesktopScreenVisibilityTracker {
  const options: DesktopScreenVisibilityTrackerOptions =
    typeof nowOrOptions === "function" ? { now: nowOrOptions } : nowOrOptions
  const now = options.now ?? (() => Math.round(performance.now()))
  const resumeSettleMs = options.resumeSettleMs ?? DESKTOP_RESUME_SETTLE_MS
  const systemPreferences = options.systemPreferences

  // Do not query powerMonitor.getSystemIdleState at construction time because
  // registerScreenVisibility runs before app.whenReady(), where a pre-ready
  // error would otherwise latch locked=true even for an unlocked session.
  // snapshot() re-queries OS idle/lock state on every read so pre-ready and
  // failing queries still fail closed.
  let locked = false
  let suspended = false
  let displayAsleep = false
  let sessionInactive = false
  let shuttingDown = false
  let resumeSettling = false
  let resumeTimer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<
    (snapshot: DesktopScreenVisibilitySnapshot) => void
  >()
  const workspaceSubIds: number[] = []

  function clearResumeTimer(): void {
    if (resumeTimer !== null) {
      clearTimeout(resumeTimer)
      resumeTimer = null
    }
    resumeSettling = false
  }

  function snapshot(): DesktopScreenVisibilitySnapshot {
    // Re-query OS idle/lock state on every read so missed lock events or
    // unknown states fail closed immediately.
    const idleLocked = queryIdleStateLocked(monitor)
    const effectiveLocked = locked || idleLocked || resumeSettling
    const visible =
      !effectiveLocked &&
      !suspended &&
      !displayAsleep &&
      !sessionInactive &&
      !shuttingDown
    return {
      visible,
      source: "electron_power_monitor",
      locked: effectiveLocked,
      suspended,
      displayAsleep,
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
    clearResumeTimer()
    locked = true
    emit()
  }
  const onUnlockScreen = () => {
    clearResumeTimer()
    locked = false
    displayAsleep = false
    sessionInactive = false
    emit()
  }
  const onSuspend = () => {
    clearResumeTimer()
    suspended = true
    emit()
  }
  const onResume = () => {
    clearResumeTimer()
    suspended = false
    // Stay fail-closed until the OS has settled its lock screen after waking.
    resumeSettling = true
    locked = true
    emit()
    resumeTimer = setTimeout(() => {
      resumeTimer = null
      resumeSettling = false
      locked = queryIdleStateLocked(monitor)
      emit()
    }, resumeSettleMs)
  }
  const onUserResignActive = () => {
    sessionInactive = true
    emit()
  }
  const onUserBecomeActive = () => {
    sessionInactive = false
    locked = queryIdleStateLocked(monitor)
    emit()
  }
  const onShutdown = () => {
    clearResumeTimer()
    shuttingDown = true
    emit()
  }

  monitor.on("lock-screen", onLockScreen)
  monitor.on("unlock-screen", onUnlockScreen)
  monitor.on("suspend", onSuspend)
  monitor.on("resume", onResume)
  monitor.on("user-did-resign-active", onUserResignActive)
  monitor.on("user-did-become-active", onUserBecomeActive)
  monitor.on("shutdown", onShutdown)

  if (typeof systemPreferences?.subscribeWorkspaceNotification === "function") {
    try {
      const sleepId = systemPreferences.subscribeWorkspaceNotification(
        "NSWorkspaceScreensDidSleepNotification",
        () => {
          displayAsleep = true
          emit()
        }
      )
      workspaceSubIds.push(sleepId)
      const wakeId = systemPreferences.subscribeWorkspaceNotification(
        "NSWorkspaceScreensDidWakeNotification",
        () => {
          displayAsleep = false
          locked = queryIdleStateLocked(monitor)
          emit()
        }
      )
      workspaceSubIds.push(wakeId)
    } catch {
      // Non-macOS or unavailable workspace notification API.
    }
  }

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
      clearResumeTimer()
      detach("lock-screen", onLockScreen)
      detach("unlock-screen", onUnlockScreen)
      detach("suspend", onSuspend)
      detach("resume", onResume)
      detach("user-did-resign-active", onUserResignActive)
      detach("user-did-become-active", onUserBecomeActive)
      detach("shutdown", onShutdown)
      if (
        typeof systemPreferences?.unsubscribeWorkspaceNotification ===
        "function"
      ) {
        for (const id of workspaceSubIds) {
          try {
            systemPreferences.unsubscribeWorkspaceNotification(id)
          } catch {
            // Best-effort cleanup
          }
        }
      }
      workspaceSubIds.length = 0
      listeners.clear()
    },
  }
}

export function registerScreenVisibility(options: {
  ipcMain: Pick<IpcMain, "handle"> & Partial<Pick<IpcMain, "removeHandler">>
  powerMonitor: PowerMonitorLike
  systemPreferences?: SystemPreferencesLike
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  getWebContents: () => Iterable<WebContents>
  now?: () => number
  resumeSettleMs?: number
}): DesktopScreenVisibilityTracker {
  const tracker = createDesktopScreenVisibilityTracker(options.powerMonitor, {
    systemPreferences: options.systemPreferences,
    now: options.now,
    resumeSettleMs: options.resumeSettleMs,
  })
  let disposed = false

  tracker.subscribe((next) => {
    const targets = Array.from(options.getWebContents())
    for (const contents of targets) {
      if (!contents.isDestroyed()) {
        contents.send(SCREEN_VISIBILITY_EVENT_CHANNEL, next)
      }
    }
  })

  options.ipcMain.handle(
    SCREEN_VISIBILITY_CHANNEL,
    (event, method: unknown) => {
      if (disposed) {
        return { ok: false, code: "disposed" }
      }
      if (!options.trustedSender(event)) {
        return { ok: false, code: "untrusted_sender" }
      }
      if (method !== "status") {
        return { ok: false, code: "unknown_method" }
      }
      return { ok: true, value: tracker.snapshot() }
    }
  )

  return {
    snapshot: () => tracker.snapshot(),
    subscribe: (listener) => tracker.subscribe(listener),
    dispose() {
      if (disposed) return
      disposed = true
      options.ipcMain.removeHandler?.(SCREEN_VISIBILITY_CHANNEL)
      tracker.dispose()
    },
  }
}
