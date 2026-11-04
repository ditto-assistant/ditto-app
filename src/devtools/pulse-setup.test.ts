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
    vi.stubEnv("VITE_PULSE_FEATURES", "")
    window.history.replaceState(null, "", "/")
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
    window.history.replaceState(null, "", "/")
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

  it.each([
    "build",
    "query",
    "malformed build with query",
    "null build with query",
  ])("preserves explicit %s overlay opt-in during setup", async (source) => {
    if (source === "build")
      vi.stubEnv("VITE_PULSE_FEATURES", '{"queryOverlay":true}')
    else {
      vi.stubEnv("VITE_SIMULATOR", "true")
      if (source === "malformed build with query")
        vi.stubEnv("VITE_PULSE_FEATURES", "{")
      if (source === "null build with query")
        vi.stubEnv("VITE_PULSE_FEATURES", "null")
      window.history.replaceState(null, "", "/?pulseFeatures=dom,queryOverlay")
    }
    pulse.controller.setFeature("queryOverlay", true)
    const badge = vi.spyOn(pulse.overlay!, "badge")
    setup(pulse)
    await queryClient.fetchQuery({
      queryKey: ["preset-query"],
      queryFn: async () => "loaded",
    })
    await vi.advanceTimersByTimeAsync(20)
    expect(badge).toHaveBeenCalledOnce()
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

  it("mirrors synthetic feed seeding and append controls", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const seed = vi.fn(() => "thread-1")
    const append = vi.fn()
    vi.stubGlobal("__dittoSimulator", {
      seedFeedFixture: seed,
      appendFeedFixture: append,
    })
    try {
      setup(pulse)
      const rows = [{ id: "pair-1" }]
      expect(
        await pulse.run("ditto.seedFeedFixture", { args: ["QA", rows] })
      ).toMatchObject({ ok: true, value: "thread-1" })
      await pulse.run("ditto.appendFeedFixture", { args: ["thread-1", rows] })
      expect(seed).toHaveBeenCalledWith("QA", rows)
      expect(append).toHaveBeenCalledWith("thread-1", rows)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

it.each(['{"dom":true}', '{"queryOverlay":false}'])(
  "enables the simulator URL overlay opt-in despite preset %s",
  async (preset) => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    vi.stubEnv("VITE_PULSE_FEATURES", preset)
    window.history.replaceState(null, "", "/?pulseFeatures=queryOverlay")
    const pulse = initPulse({
      bridge: false,
      banner: false,
      features: { queryOverlay: false },
    })
    const badge = vi.spyOn(pulse.overlay!, "badge")
    try {
      setup(pulse)
      await queryClient.fetchQuery({
        queryKey: ["late-url-opt-in"],
        queryFn: async () => "loaded",
      })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(badge).toHaveBeenCalledOnce()
    } finally {
      queryClient.clear()
      pulse.destroy()
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      window.history.replaceState(null, "", "/")
    }
  }
)
