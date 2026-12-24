import { afterEach, describe, expect, it, vi } from "vitest"

describe("machine connector grants mirror", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    vi.resetModules()
  })

  it("a superseded share refresh does not mark a newer successful read stale", async () => {
    let releaseFirst!: (value: unknown) => void
    let calls = 0
    const connectorGrantsList = vi.fn(() => {
      calls += 1
      if (calls === 1)
        return new Promise((resolve) => {
          releaseFirst = resolve
        })
      return Promise.resolve({
        enabled: true,
        grants: { "account-a": ["discord"] },
      })
    })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        connectorGrantsList,
        connectorRevoke: vi.fn().mockResolvedValue({
          service: "discord",
          granted: false,
        }),
      },
    }
    const mod = await import("./machineConnectors")
    // An older read (the share change's) is still in flight...
    const older = mod.refreshMachineConnectorGrants(["account-a"])
    // ...when a newer one (an access event's) completes.
    await mod.refreshMachineConnectorGrants(["account-a"])
    expect(mod.machineConnectorGrantsFresh()).toBe(true)
    releaseFirst({ enabled: true, grants: {} })
    expect(await older).toBeNull()
    expect(mod.machineConnectorGrantsFresh()).toBe(true)
    expect(mod.machineConnectorGrants().grants["account-a"]).toEqual([
      "discord",
    ])
  })

  it("a failed latest read marks the mirror unconfirmed but keeps it", async () => {
    const connectorGrantsList = vi
      .fn()
      .mockResolvedValueOnce({
        enabled: true,
        grants: { "account-a": ["discord"] },
      })
      .mockRejectedValueOnce(new Error("shell busy"))
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: { connectorGrantsList },
    }
    const mod = await import("./machineConnectors")
    await mod.refreshMachineConnectorGrants(["account-a"])
    expect(mod.machineConnectorGrantsLoaded()).toBe(true)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await mod.refreshMachineConnectorGrants(["account-a"])).toBeNull()
    expect(mod.machineConnectorGrantsFresh()).toBe(false)
    expect(mod.machineConnectorGrants().grants["account-a"]).toEqual([
      "discord",
    ])
  })

  it("marks the mirror unconfirmed when no read can start", async () => {
    const channels: Record<string, unknown> = {
      connectorGrantsList: vi.fn().mockResolvedValue({
        enabled: true,
        grants: { "account-a": ["discord"] },
      }),
    }
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = { channels }
    const mod = await import("./machineConnectors")
    await mod.refreshMachineConnectorGrants(["account-a"])
    expect(mod.machineConnectorGrantsFresh()).toBe(true)
    delete channels.connectorGrantsList
    expect(await mod.refreshMachineConnectorGrants(["account-a"])).toBeNull()
    expect(mod.machineConnectorGrantsFresh()).toBe(false)
  })
})
