import { afterEach, describe, expect, it, vi } from "vitest"
import { isSimulatedLiveMode } from "./liveModeSimulation"

afterEach(() => {
  vi.unstubAllEnvs()
  window.history.replaceState({}, "", "/")
})

describe("live mode simulator opt-in", () => {
  it("never enables the microphone bypass outside simulator builds", () => {
    vi.stubEnv("VITE_SIMULATOR", "false")
    window.history.replaceState({}, "", "/?scenario=live-mode-talking")
    expect(isSimulatedLiveMode()).toBe(false)
  })
  it("requires the explicit talking scenario", () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    expect(isSimulatedLiveMode()).toBe(false)
    window.history.replaceState({}, "", "/?scenario=agent-chat-live")
    expect(isSimulatedLiveMode()).toBe(false)
    window.history.replaceState({}, "", "/?scenario=live-mode-talking")
    expect(isSimulatedLiveMode()).toBe(true)
  })
})
