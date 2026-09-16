import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  window.history.replaceState({}, "", "/")
})

async function startup(simulator: boolean, search: string) {
  vi.resetModules()
  vi.stubEnv("VITE_SIMULATOR", String(simulator))
  window.history.replaceState({}, "", `/${search}`)
  return (await import("./liveModeSimulation")).isSimulatedLiveMode
}

describe("live mode simulator startup opt-in", () => {
  it("never enables the microphone bypass outside simulator builds", async () => {
    const enabled = await startup(false, "?scenario=live-mode-talking")
    expect(enabled()).toBe(false)
  })
  it.each(["", "?scenario=agent-chat-live"])(
    "requires an explicit opt-in at startup: %s",
    async (search) => {
      const enabled = await startup(true, search)
      expect(enabled()).toBe(false)
      window.history.replaceState({}, "", "/?scenario=live-mode-talking")
      expect(enabled()).toBe(false)
    }
  )
  it("preserves the selected demo when routing removes the query", async () => {
    const enabled = await startup(true, "?scenario=live-mode-talking")
    window.history.replaceState({}, "", "/chat/demo")
    expect(enabled()).toBe(true)
  })
})
