import { describe, expect, it } from "vitest"
import { createStartTimeoutGuard } from "./startTimeoutGuard"

describe("start timeout guard", () => {
  it("holds only the request that timed out", () => {
    const guard = createStartTimeoutGuard()
    expect(guard.holds("u", "", "Run tests")).toBe(false)
    guard.hold("u", "", "Run tests ")
    expect(guard.holds("u", "", "Run tests")).toBe(true)
    expect(guard.holds("u", "", "Run tests again")).toBe(false)
    expect(guard.holds("u", "app_b_owner", "Run tests")).toBe(false)
    expect(guard.holds("other", "", "Run tests")).toBe(false)
  })
})
