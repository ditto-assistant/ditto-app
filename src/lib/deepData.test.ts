import { describe, expect, it } from "vitest"
import { deepData } from "./queryData"

describe("deepData", () => {
  it("passes missing data through instead of throwing like deep()", () => {
    expect(() => deepData(undefined)).not.toThrow()
    expect(deepData(undefined)).toBeUndefined()
  })

  it("deep-reads present data", () => {
    const value = { plans: [{ id: "pro", fam: "pro" }] }
    expect(deepData(value)).toEqual(value)
  })
})
