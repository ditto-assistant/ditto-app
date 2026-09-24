import { initPulse, type Pulse } from "@omniaura/solid-pulse"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { queryClient } from "@/lib/queryClient"
import setup from "./pulse-setup"

vi.mock("@/lib/queryClient", async () => {
  const { QueryClient } = await import("@tanstack/solid-query")
  return {
    queryClient: new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    }),
  }
})

vi.mock("@/simulator/scenarioSim", () => ({
  getDittoScenarioSim: vi.fn(),
  installDittoScenarioSim: vi.fn(),
}))

describe("Pulse query diagnostics", () => {
  let pulse: Pulse

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubEnv("VITE_SIMULATOR", "")
    pulse = initPulse({
      bridge: false,
      banner: false,
      features: { solid: false, dom: false, flash: false, network: false },
    })
  })

  afterEach(() => {
    queryClient.clear()
    pulse.destroy()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it("records fetching and invalidation in Pulse without floating badges", async () => {
    const badge = vi.spyOn(pulse.overlay!, "badge")
    setup(pulse)

    await queryClient.fetchQuery({
      queryKey: ["readability-check"],
      queryFn: async () => "loaded",
    })
    await pulse.run("query.invalidate", { key: ["readability-check"] })
    await queryClient.fetchQuery({
      queryKey: ["readability-check"],
      queryFn: async () => "refreshed",
    })
    await vi.advanceTimersByTimeAsync(20)

    expect(badge).not.toHaveBeenCalled()
    expect(pulse.bus.list().map((event) => event.kind)).toEqual(
      expect.arrayContaining([
        "query.fetch.start",
        "query.fetch.success",
        "query.invalidate",
      ])
    )
    expect(await pulse.run("inspect.queries")).toMatchObject({
      ok: true,
      value: [{ key: ["readability-check"], status: "success" }],
    })
  })

  it("preserves query failures and their diagnostic events", async () => {
    setup(pulse)
    const error = new Error("Test query failed")

    await expect(
      queryClient.fetchQuery({
        queryKey: ["readability-error"],
        queryFn: async () => {
          throw error
        },
      })
    ).rejects.toBe(error)

    expect(pulse.bus.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "query.fetch.error",
          data: expect.objectContaining({ message: error.message }),
        }),
      ])
    )
  })

  it("lets developers explicitly enable query badges through Pulse", async () => {
    const badge = vi.spyOn(pulse.overlay!, "badge")
    setup(pulse)
    await pulse.run("features.set", { name: "queryOverlay", on: true })

    await queryClient.fetchQuery({
      queryKey: ["explicit-query-debugging"],
      queryFn: async () => "loaded",
    })
    await vi.advanceTimersByTimeAsync(20)

    expect(badge).toHaveBeenCalledOnce()
  })
})
