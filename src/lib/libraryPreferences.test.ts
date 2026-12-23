import { describe, expect, it } from "vitest"
import {
  LIBRARY_PREFERENCES_KEY,
  readLibraryPreferences,
  writeLibraryPreferences,
} from "./libraryPreferences"

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}

describe("libraryPreferences", () => {
  it("persists layout, sort order, and showHidden across reloads", () => {
    const local = memoryStorage()
    const saved = {
      layout: "grid" as const,
      sort: "name" as const,
      showHidden: true,
    }
    expect(writeLibraryPreferences(saved, local)).toBe(true)
    expect(readLibraryPreferences(local)).toEqual(saved)
  })

  it("validates stored fields and falls back to undefined for invalid sort values", () => {
    const local = memoryStorage()
    local.setItem(LIBRARY_PREFERENCES_KEY, "not-json")
    expect(readLibraryPreferences(local)).toEqual({ showHidden: false })

    local.setItem(
      LIBRARY_PREFERENCES_KEY,
      JSON.stringify({
        layout: "grid",
        sort: "unsupported-sort",
        showHidden: false,
      })
    )
    expect(readLibraryPreferences(local)).toEqual({
      layout: "grid",
      sort: undefined,
      showHidden: false,
    })

    local.setItem(
      LIBRARY_PREFERENCES_KEY,
      JSON.stringify({ layout: "bad", sort: "size", showHidden: "yes" })
    )
    expect(readLibraryPreferences(local)).toEqual({
      layout: undefined,
      sort: "size",
      showHidden: false,
    })
  })

  it("returns false when storage is unavailable or throws", () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota")
      },
    }
    expect(
      writeLibraryPreferences({ sort: "name", showHidden: false }, blocked)
    ).toBe(false)
    expect(
      writeLibraryPreferences({ sort: "name", showHidden: false }, null)
    ).toBe(false)
    expect(readLibraryPreferences(null)).toEqual({ showHidden: false })
  })
})
