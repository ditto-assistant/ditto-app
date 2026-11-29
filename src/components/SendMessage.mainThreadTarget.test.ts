import { describe, expect, it } from "vitest"
import { isMainThreadTarget } from "./SendMessage"

describe("isMainThreadTarget", () => {
  it("treats the bare main alias and the Space-scoped main id as Main", () => {
    expect(isMainThreadTarget("main", "app_1_owner")).toBe(true)
    expect(isMainThreadTarget("main:app_1_owner", "app_1_owner")).toBe(true)
  })

  it("does not treat private threads, other Spaces' Main, or nothing as Main", () => {
    expect(isMainThreadTarget("thread-123", "app_1_owner")).toBe(false)
    expect(isMainThreadTarget("main:app_2_other", "app_1_owner")).toBe(false)
    expect(isMainThreadTarget(null, "app_1_owner")).toBe(false)
    expect(isMainThreadTarget("main:", "")).toBe(false)
  })
})
