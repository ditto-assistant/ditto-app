import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import {
  navigationCommand,
  surfaceNavigationRequests,
} from "@/lib/surfaceNavigation"

describe("navigationCommand (DITTO-3169)", () => {
  it("announces a command that completes, once", () => {
    const before = surfaceNavigationRequests()
    navigationCommand(() => navigationCommand(() => undefined)())()
    flush()
    expect(surfaceNavigationRequests()).toBe(before + 1)
  })

  it("does not announce a command that throws, and rethrows its error", () => {
    const before = surfaceNavigationRequests()
    const failure = new Error("could not open")
    expect(() =>
      navigationCommand(() => {
        throw failure
      })()
    ).toThrow(failure)
    flush()
    expect(surfaceNavigationRequests()).toBe(before)
    // The failed command left no nesting behind: the next one still announces.
    navigationCommand(() => undefined)()
    flush()
    expect(surfaceNavigationRequests()).toBe(before + 1)
  })
})
