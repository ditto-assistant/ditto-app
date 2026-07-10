import { describe, expect, it } from "vitest"
import { depthToEraIndex } from "@/components/LiveThinkingTimeline"

describe("depthToEraIndex", () => {
  it("keeps shallow chains (0-1 tool calls) in the primordial era", () => {
    expect(depthToEraIndex(0)).toBe(0)
    expect(depthToEraIndex(1)).toBe(0)
  })

  it("advances one era per additional tool call", () => {
    expect(depthToEraIndex(2)).toBe(1) // dinosaurs
    expect(depthToEraIndex(3)).toBe(2) // ice age
    expect(depthToEraIndex(4)).toBe(3) // early humans
    expect(depthToEraIndex(5)).toBe(4) // modern
  })

  it("clamps deep chains to the final (modern) era", () => {
    expect(depthToEraIndex(6)).toBe(4)
    expect(depthToEraIndex(50)).toBe(4)
  })
})
