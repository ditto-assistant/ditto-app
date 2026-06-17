import { describe, expect, it } from "vitest"
import { scopeLabel, scopeLabels } from "./oauthScopes"

describe("scopeLabel", () => {
  it("maps known fine-grained scopes", () => {
    expect(scopeLabel("memory:read")).toBe("Read your memories")
    expect(scopeLabel("memory:delete")).toBe("Delete your memories")
    expect(scopeLabel("memory:publish")).toBe(
      "Publish memories to your public profile"
    )
  })

  it("falls back to the raw scope for unknown values", () => {
    expect(scopeLabel("memory:teleport")).toBe("memory:teleport")
  })
})

describe("scopeLabels", () => {
  it("splits, maps, and de-duplicates by label (coarse + fine-grained overlap)", () => {
    expect(scopeLabels("mcp:read memory:read offline_access")).toEqual([
      "Read your memories",
      "Stay connected when you're away (refresh access)",
    ])
  })

  it("preserves first-appearance order and keeps distinct labels", () => {
    expect(scopeLabels("memory:read memory:write memory:delete")).toEqual([
      "Read your memories",
      "Save new memories",
      "Delete your memories",
    ])
  })

  it("handles empty and whitespace-only scope strings", () => {
    expect(scopeLabels("")).toEqual([])
    expect(scopeLabels("   ")).toEqual([])
  })

  it("ignores extra whitespace between scopes", () => {
    expect(scopeLabels("  memory:read   memory:write  ")).toEqual([
      "Read your memories",
      "Save new memories",
    ])
  })
})
