import { describe, expect, it } from "vitest"
import {
  readV2FilePreferences,
  v2FileFolder,
  v2FileIdentity,
  v2FilePreferenceKey,
  writeV2FilePreferences,
} from "./v2FilePreferences"

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}

describe("Files preferences", () => {
  it("persists favorites and layout while isolating users and memories", () => {
    const local = storage()
    const preferences = {
      layout: "grid" as const,
      starred: [v2FileIdentity({ agentId: "main", id: "same-file" })],
    }
    expect(
      writeV2FilePreferences("user-1", "graph-1", preferences, local)
    ).toBe(true)
    expect(readV2FilePreferences("user-1", "graph-1", local)).toEqual(
      preferences
    )
    expect(readV2FilePreferences("user-2", "graph-1", local).starred).toEqual(
      []
    )
    expect(readV2FilePreferences("user-1", "graph-2", local).starred).toEqual(
      []
    )
    expect(v2FileIdentity({ agentId: "main", id: "same-file" })).not.toBe(
      v2FileIdentity({ agentId: "another", id: "same-file" })
    )
  })
  it("tolerates corrupt data and validates saved fields", () => {
    const local = storage()
    const key = v2FilePreferenceKey("user", "")
    local.setItem(key, "not-json")
    expect(readV2FilePreferences("user", "", local)).toEqual({
      layout: "list",
      starred: [],
    })
    local.setItem(
      key,
      JSON.stringify({ layout: "bad", starred: ["one", "one", 2, null] })
    )
    expect(readV2FilePreferences("user", "", local)).toEqual({
      layout: "list",
      starred: ["one"],
    })
  })
  it("reports unavailable storage instead of claiming favorites were saved", () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota")
      },
    }
    expect(
      writeV2FilePreferences(
        "user",
        "",
        { layout: "grid", starred: [] },
        blocked
      )
    ).toBe(false)
    expect(
      writeV2FilePreferences("", "", { layout: "grid", starred: [] }, storage())
    ).toBe(false)
  })
  it("normalizes nested file paths without inventing a location", () => {
    expect(v2FileFolder({ path: "/notes/q3/brief.md" })).toBe("notes/q3")
    expect(v2FileFolder({ path: "notes\\q3\\brief.md" })).toBe("notes/q3")
    expect(v2FileFolder({ path: "brief.md" })).toBe("")
  })
})
