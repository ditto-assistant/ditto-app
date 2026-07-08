import { describe, expect, it, vi } from "vitest"
import {
  graphAliasMatches,
  normalizeGraphAliasForCompare,
} from "./activeGraphParam"

describe("graph alias matching", () => {
  it("seeds the active alias from the current URL before the provider mounts", async () => {
    const previousUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    window.history.pushState({}, "", "/chat/thread-1?graph=%40minos")
    vi.resetModules()
    try {
      const mod = await import("./activeGraphParam")

      expect(mod.activeGraphAlias()).toBe("@minos")
    } finally {
      window.history.pushState({}, "", previousUrl || "/")
    }
  })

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
