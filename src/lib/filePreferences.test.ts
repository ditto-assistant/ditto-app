import { describe, expect, it } from "vitest"
import {
  fileFolder,
  fileIdentity,
  filePreferenceKey,
  readFilePreferences,
  writeFilePreferences,
} from "./filePreferences"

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
      starred: [fileIdentity({ agentId: "main", id: "same-file" })],
    }
    expect(writeFilePreferences("user-1", "graph-1", preferences, local)).toBe(
      true
    )
    expect(readFilePreferences("user-1", "graph-1", local)).toEqual(preferences)
    expect(readFilePreferences("user-2", "graph-1", local).starred).toEqual([])
    expect(readFilePreferences("user-1", "graph-2", local).starred).toEqual([])
    expect(fileIdentity({ agentId: "main", id: "same-file" })).not.toBe(
      fileIdentity({ agentId: "another", id: "same-file" })
    )
  })
  it("tolerates corrupt data and validates saved fields", () => {
    const local = storage()
    const key = filePreferenceKey("user", "")
    local.setItem(key, "not-json")
    expect(readFilePreferences("user", "", local)).toEqual({
      layout: "list",
      starred: [],
    })
    local.setItem(
      key,
      JSON.stringify({ layout: "bad", starred: ["one", "one", 2, null] })
    )
    expect(readFilePreferences("user", "", local)).toEqual({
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
      writeFilePreferences("user", "", { layout: "grid", starred: [] }, blocked)
    ).toBe(false)
    expect(
      writeFilePreferences("", "", { layout: "grid", starred: [] }, storage())
    ).toBe(false)
  })
  it("normalizes nested file paths without inventing a location", () => {
    expect(fileFolder({ path: "/notes/q3/brief.md" })).toBe("notes/q3")
    expect(fileFolder({ path: "notes\\q3\\brief.md" })).toBe("notes/q3")
    expect(fileFolder({ path: "brief.md" })).toBe("")
  })
})
