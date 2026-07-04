import { describe, expect, it } from "vitest"
import {
  graphAliasMatches,
  normalizeGraphAliasForCompare,
} from "./activeGraphParam"

describe("graph alias matching", () => {
  it("treats a leading @ as optional for shared graph URL aliases", () => {
    expect(normalizeGraphAliasForCompare("@minos")).toBe("minos")
    expect(graphAliasMatches("@minos", "minos")).toBe(true)
    expect(graphAliasMatches("@minos/research", "minos/research")).toBe(true)
  })

  it("still prefers exact alias equality and does not match unrelated handles", () => {
    expect(graphAliasMatches("minos-core", "minos-core")).toBe(true)
    expect(graphAliasMatches("@minos", "minos-core")).toBe(false)
  })
})
