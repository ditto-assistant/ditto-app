import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createDesktopScreenVisibilityTracker,
  DESKTOP_RESUME_SETTLE_MS,
  registerScreenVisibility,
  SCREEN_VISIBILITY_CHANNEL,
  SCREEN_VISIBILITY_EVENT_CHANNEL,
} from "./screenVisibility"

class FakePowerMonitor extends EventEmitter {
  idleState: "active" | "idle" | "locked" | "unknown" = "active"
  throwOnIdle = false
  getSystemIdleState(_threshold: number): string {
    if (this.throwOnIdle) throw new Error("unavailable")
    return this.idleState
  }
}

class FakeSystemPreferences {
  private nextId = 1
  private subs = new Map<number, { event: string; callback: () => void }>()
  subscribeWorkspaceNotification(event: string, callback: () => void): number {
    const id = this.nextId++
    this.subs.set(id, { event, callback })
    return id
  }
  unsubscribeWorkspaceNotification(id: number): void {
    this.subs.delete(id)
  }
  emit(event: string): void {
    for (const sub of this.subs.values()) {
      if (sub.event === event) sub.callback()
    }
  }
  get subscriberCount(): number {
    return this.subs.size
  }
}

describe("desktop screenVisibility tracker", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("reports visible=true when awake and unlocked, false on lock/suspend/display-sleep/shutdown, and stays fail-closed while resume settles", () => {
    const monitor = new FakePowerMonitor()
    const sysPrefs = new FakeSystemPreferences()
    let now = 1_700_000_000_000
    const tracker = createDesktopScreenVisibilityTracker(monitor, {
      systemPreferences: sysPrefs,
      now: () => now,
    })
    const events: boolean[] = []
    tracker.subscribe((snap) => events.push(snap.visible))

    expect(tracker.snapshot()).toEqual({
      visible: true,
      source: "electron_power_monitor",
      locked: false,
      suspended: false,
      displayAsleep: false,
      observedAtMs: now,
    })

    // Display sleep without lock -> immediately visible=false
    now += 1000
    sysPrefs.emit("NSWorkspaceScreensDidSleepNotification")
    expect(tracker.snapshot().visible).toBe(false)
    expect(tracker.snapshot().displayAsleep).toBe(true)

    // Display wakes while unlocked -> visible=true
    now += 1000
    sysPrefs.emit("NSWorkspaceScreensDidWakeNotification")
    expect(tracker.snapshot().visible).toBe(true)
    expect(tracker.snapshot().displayAsleep).toBe(false)

    now += 1000
    monitor.idleState = "locked"
    monitor.emit("lock-screen")
    expect(tracker.snapshot().visible).toBe(false)
    expect(tracker.snapshot().locked).toBe(true)

    now += 1000
    monitor.idleState = "active"
    monitor.emit("unlock-screen")
    expect(tracker.snapshot().visible).toBe(true)
    expect(tracker.snapshot().locked).toBe(false)

    now += 1000
    monitor.emit("suspend")
    expect(tracker.snapshot().visible).toBe(false)
    expect(tracker.snapshot().suspended).toBe(true)

    // Resume stays fail-closed until settle timer finishes, even if OS momentarily reports active
    now += 1000
    monitor.idleState = "active"
    monitor.emit("resume")
    expect(tracker.snapshot().visible).toBe(false)
    expect(tracker.snapshot().suspended).toBe(false)
    expect(tracker.snapshot().locked).toBe(true)

    // If OS settles into locked before timer fires, stays false
    monitor.idleState = "locked"
    vi.advanceTimersByTime(DESKTOP_RESUME_SETTLE_MS)
    expect(tracker.snapshot().visible).toBe(false)

    // Unlock restores visibility
    now += 1000
    monitor.idleState = "active"
    monitor.emit("unlock-screen")
    expect(tracker.snapshot().visible).toBe(true)

    // Fast user switch -> false; return -> true
    monitor.emit("user-did-resign-active")
    expect(tracker.snapshot().visible).toBe(false)
    monitor.emit("user-did-become-active")
    expect(tracker.snapshot().visible).toBe(true)

    now += 1000
    monitor.emit("shutdown")
    expect(tracker.snapshot().visible).toBe(false)

    expect(events).toEqual([
      false, // display sleep
      true, // display wake
      false, // lock
      true, // unlock
      false, // suspend
      false, // resume (settling fail-closed)
      false, // resume settled while locked
      true, // unlock
      false, // user-did-resign-active
      true, // user-did-become-active
      false, // shutdown
    ])
    tracker.dispose()
    expect(sysPrefs.subscriberCount).toBe(0)
  })

  it("fails closed when idle state is locked, unknown, or throws", () => {
    const lockedMonitor = new FakePowerMonitor()
    lockedMonitor.idleState = "locked"
    const lockedTracker = createDesktopScreenVisibilityTracker(lockedMonitor)
    expect(lockedTracker.snapshot().visible).toBe(false)
    lockedTracker.dispose()

    const unknownMonitor = new FakePowerMonitor()
    unknownMonitor.idleState = "unknown"
    const unknownTracker = createDesktopScreenVisibilityTracker(unknownMonitor)
    expect(unknownTracker.snapshot().visible).toBe(false)
    unknownTracker.dispose()

    const failingMonitor = new FakePowerMonitor()
    failingMonitor.throwOnIdle = true
    const failingTracker = createDesktopScreenVisibilityTracker(failingMonitor)
    expect(failingTracker.snapshot().visible).toBe(false)
    // Once Electron finishes app.whenReady() and getSystemIdleState succeeds
    // with "active", a pre-ready throw must not remain latched as locked.
    failingMonitor.throwOnIdle = false
    failingMonitor.idleState = "active"
    expect(failingTracker.snapshot().visible).toBe(true)
    expect(failingTracker.snapshot().locked).toBe(false)
    failingTracker.dispose()
  })

  it("registers IPC handler with trustedSender guard and broadcasts transitions", () => {
    const monitor = new FakePowerMonitor()
    const handlers = new Map<
      string,
      (event: unknown, method: unknown) => unknown
    >()
    const removedChannels: string[] = []
    const send = vi.fn()
    const tracker = registerScreenVisibility({
      ipcMain: {
        handle: (channel, handler) => {
          handlers.set(channel, handler as (e: unknown, m: unknown) => unknown)
        },
        removeHandler: (channel) => {
          removedChannels.push(channel)
          handlers.delete(channel)
        },
      },
      powerMonitor: monitor,
      trustedSender: (event) =>
        (event as { trusted?: boolean }).trusted === true,
      getWebContents: () => [
        {
          isDestroyed: () => false,
          send,
        } as unknown as Electron.WebContents,
      ],
      now: () => 42,
    })

    const handler = handlers.get(SCREEN_VISIBILITY_CHANNEL)
    expect(handler).toBeDefined()
    expect(handler!({ trusted: false }, "status")).toEqual({
      ok: false,
      code: "untrusted_sender",
    })
    expect(handler!({ trusted: true }, "status")).toEqual({
      ok: true,
      value: {
        visible: true,
        source: "electron_power_monitor",
        locked: false,
        suspended: false,
        displayAsleep: false,
        observedAtMs: 42,
      },
    })

    monitor.idleState = "locked"
    monitor.emit("lock-screen")
    expect(send).toHaveBeenCalledWith(SCREEN_VISIBILITY_EVENT_CHANNEL, {
      visible: false,
      source: "electron_power_monitor",
      locked: true,
      suspended: false,
      displayAsleep: false,
      observedAtMs: 42,
    })

    tracker.dispose()
    expect(removedChannels).toEqual([SCREEN_VISIBILITY_CHANNEL])
    expect(handlers.has(SCREEN_VISIBILITY_CHANNEL)).toBe(false)
    expect(handler!({ trusted: true }, "status")).toEqual({
      ok: false,
      code: "disposed",
    })
  })
})
