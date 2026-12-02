import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"
import {
  createDesktopScreenVisibilityTracker,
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

describe("desktop screenVisibility tracker", () => {
  it("reports visible=true when awake and unlocked, and false on lock/suspend/shutdown", () => {
    const monitor = new FakePowerMonitor()
    let now = 1_700_000_000_000
    const tracker = createDesktopScreenVisibilityTracker(monitor, () => now)
    const events: boolean[] = []
    tracker.subscribe((snap) => events.push(snap.visible))

    expect(tracker.snapshot()).toEqual({
      visible: true,
      source: "electron_power_monitor",
      locked: false,
      suspended: false,
      observedAtMs: now,
    })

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

    // Resuming onto a locked screen must stay visible=false!
    now += 1000
    monitor.idleState = "locked"
    monitor.emit("resume")
    expect(tracker.snapshot().visible).toBe(false)
    expect(tracker.snapshot().suspended).toBe(false)
    expect(tracker.snapshot().locked).toBe(true)

    now += 1000
    monitor.idleState = "active"
    monitor.emit("unlock-screen")
    expect(tracker.snapshot().visible).toBe(true)

    now += 1000
    monitor.emit("shutdown")
    expect(tracker.snapshot().visible).toBe(false)

    expect(events).toEqual([false, true, false, false, true, false])
    tracker.dispose()
  })

  it("fails closed when initial idle state is locked or throws", () => {
    const lockedMonitor = new FakePowerMonitor()
    lockedMonitor.idleState = "locked"
    const lockedTracker = createDesktopScreenVisibilityTracker(lockedMonitor)
    expect(lockedTracker.snapshot().visible).toBe(false)
    lockedTracker.dispose()

    const failingMonitor = new FakePowerMonitor()
    failingMonitor.throwOnIdle = true
    const failingTracker = createDesktopScreenVisibilityTracker(failingMonitor)
    expect(failingTracker.snapshot().visible).toBe(false)
    failingTracker.dispose()
  })

  it("registers IPC handler with trustedSender guard and broadcasts transitions", () => {
    const monitor = new FakePowerMonitor()
    const handlers = new Map<
      string,
      (event: unknown, method: unknown) => unknown
    >()
    const send = vi.fn()
    const tracker = registerScreenVisibility({
      ipcMain: {
        handle: (channel, handler) => {
          handlers.set(channel, handler as (e: unknown, m: unknown) => unknown)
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
        observedAtMs: 42,
      },
    })

    monitor.emit("lock-screen")
    expect(send).toHaveBeenCalledWith(SCREEN_VISIBILITY_EVENT_CHANNEL, {
      visible: false,
      source: "electron_power_monitor",
      locked: true,
      suspended: false,
      observedAtMs: 42,
    })

    tracker.dispose()
  })
})
