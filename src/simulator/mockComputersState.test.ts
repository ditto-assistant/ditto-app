import { beforeEach, describe, expect, it } from "vitest"
import {
  getSimulatorAllHosts,
  getSimulatorComputersList,
  resetSimulatorComputers,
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
