import { describe, expect, it } from "vitest"
import {
  DEFAULT_AUTO_UPDATE_QUIET_MS,
  LocalActivityRegistry,
} from "./localActivityRegistry"

describe("LocalActivityRegistry", () => {
  it("tracks leases, resets quiet clock on release, and gates tryBeginDrain on continuous quiescence", () => {
    let now = 1_000_000
    const registry = new LocalActivityRegistry({ now: () => now })

    expect(registry.isIdle()).toBe(true)
    expect(registry.continuousQuietMs()).toBe(0)
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(false)

    // Acquire a browser turn lease and advance 15 minutes: still not quiet.
    const lease = registry.acquireLease(
      "browser",
      "turn-1",
      "Built-in browser turn in progress"
    )
    now += 15 * 60_000
    expect(registry.isIdle()).toBe(false)
    expect(registry.continuousQuietMs()).toBe(0)
    expect(registry.activeWorkReasons().map((r) => r.label)).toEqual([
      "Built-in browser turn in progress",
    ])
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(false)

    // Releasing resets the quiet clock to the release timestamp.
    lease.release()
    expect(registry.isIdle()).toBe(true)
    expect(registry.continuousQuietMs()).toBe(0)

    // 9m59s later: still below the 10-minute continuous quiet threshold.
    now += DEFAULT_AUTO_UPDATE_QUIET_MS - 1_000
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(false)

    // 1 second later: 10 full continuous minutes quiet -> drain succeeds.
    now += 1_000
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(true)
    expect(registry.isDraining()).toBe(true)

    // A second concurrent drain attempt fails while already draining.
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(false)

    // If new work acquires a lease during drain, drain is cancelled and flagged interrupted.
    const urgent = registry.acquireLease(
      "local_channels",
      "discord-send",
      "Discord message send in progress"
    )
    expect(registry.isDraining()).toBe(false)
    expect(registry.wasDrainInterrupted()).toBe(true)
    urgent.release()
  })

  it("queries dynamic probes and fails closed if a probe throws", () => {
    let now = 5_000_000
    const registry = new LocalActivityRegistry({ now: () => now })
    let scheduledPostImminent = true

    const unregister = registry.registerProbe("social-schedule", (ts) =>
      scheduledPostImminent
        ? [
            {
              kind: "social_write",
              id: "ig-post-1",
              label: "Scheduled Instagram post due within 10 minutes",
              since: ts,
            },
          ]
        : []
    )

    now += 20 * 60_000
    expect(registry.isIdle()).toBe(false)
    expect(registry.continuousQuietMs()).toBe(0)
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(false)

    scheduledPostImminent = false
    // Must wait 10 continuous minutes AFTER the probe stops reporting work.
    expect(registry.continuousQuietMs()).toBe(0)
    now += DEFAULT_AUTO_UPDATE_QUIET_MS
    expect(registry.tryBeginDrain(DEFAULT_AUTO_UPDATE_QUIET_MS)).toBe(true)
    registry.endDrain()
    unregister()

    registry.registerProbe("broken", () => {
      throw new Error("boom")
    })
    expect(registry.isIdle()).toBe(false)
    expect(registry.snapshot().activeWorkReasons[0]?.label).toContain(
      "Unable to verify"
    )

    const registry2 = new LocalActivityRegistry({ now: () => now })
    registry2.registerProbe("malformed", () => null as unknown as [])
    expect(registry2.isIdle()).toBe(false)
  })
})
