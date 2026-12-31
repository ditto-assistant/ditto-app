import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RolloutVariant } from "@/api/featureRollouts"
import { resetFlagExposuresForTests, useFlagExposure } from "./useFlagExposure"

const api = vi.hoisted(() => ({ report: vi.fn() }))
vi.mock("@/api/featureRollouts", () => ({ reportFlagExposure: api.report }))

let visibility: DocumentVisibilityState = "visible"

function mount(reached: () => RolloutVariant | undefined) {
  function Probe() {
    useFlagExposure("f", () => "u1", reached)
    return null
  }
  return render(() => <Probe />)
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  )
  resetFlagExposuresForTests()
  api.report.mockReset().mockResolvedValue("done")
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("useFlagExposure", () => {
  it("reports once, when the feature is reached", async () => {
    const [reached, setReached] = createSignal<RolloutVariant | undefined>()
    mount(reached)
    expect(api.report).not.toHaveBeenCalled()
    setReached("control")
    flush()
    setReached(undefined)
    flush()
    setReached("control")
    flush()
    await vi.runAllTimersAsync()
    expect(api.report.mock.calls).toEqual([["f", "u1", "control"]])
  })

  it("waits for a hidden page to be looked at", () => {
    visibility = "hidden"
    mount(() => "treatment")
    expect(api.report).not.toHaveBeenCalled()
    visibility = "visible"
    document.dispatchEvent(new Event("visibilitychange"))
    expect(api.report).toHaveBeenCalledOnce()
  })

  it("retries a failure a few times, then leaves it to the next visit", async () => {
    api.report.mockResolvedValueOnce("retry").mockRejectedValue(new Error("x"))
    const first = mount(() => "control")
    await vi.runAllTimersAsync()
    expect(api.report).toHaveBeenCalledTimes(4)
    first.unmount()
    mount(() => "control")
    expect(api.report).toHaveBeenCalledTimes(5)
  })
})
