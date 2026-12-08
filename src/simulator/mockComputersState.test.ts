import { beforeEach, describe, expect, it, vi } from "vitest"
import { SIMULATOR_LIVE_VIEW_WS_PREFIX } from "@/api/computers"
import {
  createSimulatorComputerGrant,
  getSimulatorAllHosts,
  getSimulatorComputersList,
  handBackSimulatorComputer,
  listSimulatorAllComputerActions,
  listSimulatorComputerActions,
  listSimulatorComputerGrants,
  mintSimulatorComputerLiveViewToken,
  resetSimulatorComputers,
  revokeSimulatorComputerGrant,
  setSimulatorLocalHostPermissions,
  stopAllSimulatorComputers,
  takeOverSimulatorComputer,
  updateSimulatorLocalHost,
} from "./mockComputersState"

describe("mockComputersState host persistence", () => {
  beforeEach(() => {
    resetSimulatorComputers()
  })

  it("persists PATCH changes to sim-host-laptop across subsequent GET /api/v5/hosts reads", () => {
    const patched = updateSimulatorLocalHost("sim-host-laptop", {
      displayName: "Work Laptop",
      computerEnabled: true,
    })

    expect(patched).not.toBeNull()
    expect(patched?.displayName).toBe("Work Laptop")
    expect(patched?.computerEnabled).toBe(true)

    const hosts = getSimulatorAllHosts()
    const laptop = hosts.find((h) => h.id === "sim-host-laptop")
    expect(laptop).toBeDefined()
    expect(laptop?.displayName).toBe("Work Laptop")
    expect(laptop?.computerEnabled).toBe(true)
  })

  it("persists PATCH changes to enrolled hosts across both hosts and computers lists", () => {
    const hostId = "11111111-1111-4111-8111-111111111111"
    const patched = updateSimulatorLocalHost(hostId, {
      displayName: "Renamed MacBook",
      computerEnabled: false,
    })

    expect(patched).not.toBeNull()
    expect(patched?.displayName).toBe("Renamed MacBook")
    expect(patched?.computerEnabled).toBe(false)

    const hosts = getSimulatorAllHosts()
    const host = hosts.find((h) => h.id === hostId)
    expect(host?.displayName).toBe("Renamed MacBook")
    expect(host?.computerEnabled).toBe(false)

    const computers = getSimulatorComputersList("main", "").computers
    const comp = computers.find((c) => c.id === `host:${hostId}`)
    expect(comp?.displayName).toBe("Renamed MacBook")
    expect(comp?.enabled).toBe(false)
    expect(comp?.presence).toBe("disabled")
  })

  it("returns null for unknown host IDs", () => {
    expect(
      updateSimulatorLocalHost("00000000-0000-4000-8000-000000000099", {
        displayName: "Nope",
      })
    ).toBeNull()
  })
})

describe("mockComputersState P2 grants and actions", () => {
  beforeEach(() => {
    resetSimulatorComputers()
  })

  it("audits and counts every unexpired grant cleared by Stop All, including non-active computer IDs", () => {
    const inactiveId = "host:non-active-mac-9999"
    createSimulatorComputerGrant(inactiveId, {
      maxActionClass: "act",
      appName: "Notes",
      durationMinutes: 15,
    })
    expect(listSimulatorComputerGrants(inactiveId).grants).toHaveLength(1)

    const res = stopAllSimulatorComputers()
    expect(res.revokedGrantsCount).toBeGreaterThanOrEqual(1)
    expect(listSimulatorComputerGrants(inactiveId).grants).toHaveLength(0)

    const actions = listSimulatorComputerActions(inactiveId).actions
    expect(
      actions.some(
        (a) =>
          a.toolName === "grant_revoked" &&
          a.summary.includes("stop_all") &&
          a.computerId === inactiveId
      )
    ).toBe(true)
  })

  it("generates distinct action IDs for grant creations in the same millisecond", () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)
    try {
      const compId = "host:same-ms-mac"
      createSimulatorComputerGrant(compId, {
        maxActionClass: "act",
        appName: "Notes",
      })
      createSimulatorComputerGrant(compId, {
        maxActionClass: "observe",
        appName: "Safari",
      })

      const actions = listSimulatorComputerActions(compId).actions
      expect(actions).toHaveLength(2)
      expect(actions[0]!.id).not.toBe(actions[1]!.id)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it("caps listSimulatorComputerActions to at most 50 matching actions", () => {
    const compId = "host:many-actions-mac"
    for (let i = 0; i < 65; i++) {
      createSimulatorComputerGrant(compId, {
        maxActionClass: "observe",
        appName: `App ${i}`,
      })
    }
    const { actions, nextBefore } = listSimulatorComputerActions(compId)
    expect(actions).toHaveLength(50)
    expect(nextBefore).toBe(actions[49]!.id)
  })

  it("generates collision-free action IDs in the same millisecond even when Math.random is constant", () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)
    const randSpy = vi.spyOn(Math, "random").mockReturnValue(0.123456)
    try {
      const compId = "host:11111111-1111-4111-8111-111111111111"
      const g1 = createSimulatorComputerGrant(compId, {
        maxActionClass: "act",
        appName: "Notes",
      })
      const g2 = createSimulatorComputerGrant(compId, {
        maxActionClass: "observe",
        appName: "Safari",
      })
      revokeSimulatorComputerGrant(g1.grant.id)
      takeOverSimulatorComputer(compId)
      handBackSimulatorComputer(compId, "done")
      stopAllSimulatorComputers()

      expect(g1.grant.id).not.toBe(g2.grant.id)
      const actions = listSimulatorComputerActions(compId).actions
      const ids = actions.map((a) => a.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids.length).toBeGreaterThanOrEqual(6)
    } finally {
      nowSpy.mockRestore()
      randSpy.mockRestore()
    }
  })

  it("supports cursor pagination (before / nextBefore) in listSimulatorAllComputerActions", () => {
    const compId = "host:11111111-1111-4111-8111-111111111111"
    for (let i = 0; i < 5; i++) {
      createSimulatorComputerGrant(compId, {
        maxActionClass: "observe",
        appName: `App ${i}`,
      })
    }

    const page1 = listSimulatorAllComputerActions({ limit: 3 })
    expect(page1.actions).toHaveLength(3)
    expect(page1.nextBefore).toBe(page1.actions[2]!.id)

    // Prepending a new action between pages must not cause page 2 to repeat or skip rows.
    createSimulatorComputerGrant(compId, {
      maxActionClass: "act",
      appName: "InsertedBetweenPages",
    })

    const page2 = listSimulatorAllComputerActions({
      limit: 3,
      before: page1.nextBefore,
    })
    expect(page2.actions).toHaveLength(3)
    expect(page2.nextBefore).toBe(page2.actions[2]!.id)

    const page3 = listSimulatorAllComputerActions({
      limit: 3,
      before: page2.nextBefore,
    })
    expect(page3.actions).toHaveLength(1)
    expect(page3.nextBefore).toBeUndefined()

    const combinedIds = [
      ...page1.actions,
      ...page2.actions,
      ...page3.actions,
    ].map((a) => a.id)
    expect(new Set(combinedIds).size).toBe(7)
  })

  it("mints simulator-handled live-view wsPath reflecting host availability and screen recording permission", () => {
    const onlineToken = mintSimulatorComputerLiveViewToken(
      "host:11111111-1111-4111-8111-111111111111",
      "viewer-1"
    )
    expect(onlineToken).not.toBeNull()
    expect(onlineToken!.relayConnected).toBe(true)
    expect(onlineToken!.wsPath).toBe(
      `${SIMULATOR_LIVE_VIEW_WS_PREFIX}${encodeURIComponent("host:11111111-1111-4111-8111-111111111111")}`
    )

    const noPermToken = mintSimulatorComputerLiveViewToken(
      "host:33333333-3333-4333-8333-333333333333",
      "viewer-2"
    )
    expect(noPermToken).not.toBeNull()
    expect(noPermToken!.relayConnected).toBe(true)
    expect(noPermToken!.wsPath).toContain(
      "?status=permissions_needed&code=screen_recording_missing"
    )

    // Online, enabled host with screen recording granted but accessibility missing
    // must report permissions_needed with accessibility_missing rather than streaming.
    const hostId = "11111111-1111-4111-8111-111111111111"
    setSimulatorLocalHostPermissions(hostId, {
      screenRecording: true,
      accessibility: false,
    })
    const accessibilityOnly = getSimulatorComputersList("main", "").computers
    expect(
      accessibilityOnly.find((c) => c.id === `host:${hostId}`)?.presence
    ).toBe("permissions_needed")
    const noAccessibilityToken = mintSimulatorComputerLiveViewToken(
      `host:${hostId}`,
      "viewer-2b"
    )
    expect(noAccessibilityToken).not.toBeNull()
    expect(noAccessibilityToken!.relayConnected).toBe(true)
    expect(noAccessibilityToken!.wsPath).toContain(
      "?status=permissions_needed&code=accessibility_missing"
    )

    // Missing both permissions emits permissions_missing.
    setSimulatorLocalHostPermissions(hostId, {
      screenRecording: false,
      accessibility: false,
    })
    const neitherPermToken = mintSimulatorComputerLiveViewToken(
      `host:${hostId}`,
      "viewer-2c"
    )
    expect(neitherPermToken).not.toBeNull()
    expect(neitherPermToken!.wsPath).toContain(
      "?status=permissions_needed&code=permissions_missing"
    )

    const asleepToken = mintSimulatorComputerLiveViewToken(
      "host:22222222-2222-4222-8222-222222222222",
      "viewer-3"
    )
    expect(asleepToken).not.toBeNull()
    expect(asleepToken!.relayConnected).toBe(false)
    expect(asleepToken!.wsPath.startsWith(SIMULATOR_LIVE_VIEW_WS_PREFIX)).toBe(
      true
    )
  })
})
