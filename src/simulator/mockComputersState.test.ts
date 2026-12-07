import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  createSimulatorComputerGrant,
  getSimulatorAllHosts,
  getSimulatorComputersList,
  listSimulatorComputerActions,
  listSimulatorComputerGrants,
  resetSimulatorComputers,
  stopAllSimulatorComputers,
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
    const { actions } = listSimulatorComputerActions(compId)
    expect(actions).toHaveLength(50)
  })
})
