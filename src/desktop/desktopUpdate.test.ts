import { describe, expect, it } from "vitest"
import { formatIdleUpdateStatus, parseUpdateSnapshot } from "./desktopUpdate"

describe("desktopUpdate idle auto-update parsing and formatting", () => {
  it("preserves autoUpdateWhenIdle and filters valid idleRestartBlockedReasons", () => {
    const parsed = parseUpdateSnapshot({
      kind: "ready",
      version: "2.1.0",
      currentVersion: "2.0.0",
      percent: 100,
      manual: false,
      failed: null,
      checkedAt: 1_760_000_000_000,
      seq: 5,
      autoUpdateWhenIdle: true,
      idleRestartBlockedReasons: ["Discord bridge", "", 42, "1 browser tab"],
    })
    expect(parsed).toMatchObject({
      kind: "ready",
      version: "2.1.0",
      autoUpdateWhenIdle: true,
      idleRestartBlockedReasons: ["Discord bridge", "1 browser tab"],
    })
  })

  it("formats blocker reasons and ready/up-to-date states cleanly", () => {
    const blocked = parseUpdateSnapshot({
      kind: "ready",
      version: "2.1.0",
      currentVersion: "2.0.0",
      percent: 100,
      manual: false,
      failed: null,
      checkedAt: 1,
      seq: 2,
      autoUpdateWhenIdle: true,
      idleRestartBlockedReasons: ["Discord bridge", "1 browser tab"],
    })
    expect(formatIdleUpdateStatus(blocked)).toBe(
      "Update 2.1.0 ready: waiting for local services to stop (Discord bridge, 1 browser tab)."
    )

    const manualReadyWithActiveWork = parseUpdateSnapshot({
      kind: "ready",
      version: "2.1.0",
      currentVersion: "2.0.0",
      percent: 100,
      manual: false,
      failed: null,
      checkedAt: 1,
      seq: 3,
      autoUpdateWhenIdle: false,
      idleRestartBlockedReasons: ["Discord bridge"],
    })
    expect(formatIdleUpdateStatus(manualReadyWithActiveWork)).toBe(
      "Update 2.1.0 ready to install."
    )

    const unblocked = parseUpdateSnapshot({
      kind: "ready",
      version: "2.1.0",
      currentVersion: "2.0.0",
      percent: 100,
      manual: false,
      failed: null,
      checkedAt: 1,
      seq: 3,
      autoUpdateWhenIdle: true,
      idleRestartBlockedReasons: [],
    })
    expect(formatIdleUpdateStatus(unblocked)).toBe(
      "Update 2.1.0 ready: will install automatically once Ditto is idle."
    )

    const current = parseUpdateSnapshot({
      kind: "current",
      version: null,
      currentVersion: "2.1.0",
      percent: null,
      manual: true,
      failed: null,
      checkedAt: 1,
      seq: 4,
      autoUpdateWhenIdle: false,
    })
    expect(formatIdleUpdateStatus(current)).toBe(
      "Ditto Desktop 2.1.0 is up to date."
    )
  })
})
