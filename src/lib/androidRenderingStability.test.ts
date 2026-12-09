import { createEffect, createRoot, createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  isAndroidRenderingStabilityEnabled,
  setAndroidRenderingStabilityEnabled,
} from "./androidRenderingStability"

afterEach(() => {
  setAndroidRenderingStabilityEnabled(false)
})

describe("androidRenderingStability runtime bridge", () => {
  it("copies reactive flag changes to runtime state via Solid 2 createEffect and resets on cleanup", () => {
    expect(isAndroidRenderingStabilityEnabled()).toBe(false)

    let setFlag!: (next: boolean) => void
    const dispose = createRoot((disposeRoot) => {
      const [flag, setFlagSignal] = createSignal(false)
      setFlag = setFlagSignal
      createEffect(flag, (enabled) => {
        setAndroidRenderingStabilityEnabled(enabled)
      })
      return disposeRoot
    })

    flush()
    expect(isAndroidRenderingStabilityEnabled()).toBe(false)
    setFlag(true)
    flush()
    expect(isAndroidRenderingStabilityEnabled()).toBe(true)
    setFlag(false)
    flush()
    expect(isAndroidRenderingStabilityEnabled()).toBe(false)
    setFlag(true)
    flush()
    expect(isAndroidRenderingStabilityEnabled()).toBe(true)

    dispose()
    setAndroidRenderingStabilityEnabled(false)
    expect(isAndroidRenderingStabilityEnabled()).toBe(false)
  })
})
