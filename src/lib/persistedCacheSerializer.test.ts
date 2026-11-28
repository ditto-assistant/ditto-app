import { describe, expect, it } from "vitest"
import {
  deserializePersistedCache,
  serializePersistedCache,
} from "./persistedCacheSerializer"

describe("persisted cache serializer", () => {
  it("restores Dates at any depth, including inside arrays", () => {
    const at = new Date("2026-11-27T10:00:00.000Z")
    const value = {
      clientState: {
        queries: [
          {
            queryKey: ["peer-earnings", "u1"],
            state: {
              data: { entries: [{ at, kind: "earned", credits: 3 }] },
            },
          },
        ],
      },
      lastMessage: { at },
    }
    const restored = deserializePersistedCache<typeof value>(
      serializePersistedCache(value)
    )
    const entry = restored.clientState.queries[0].state.data.entries[0]
    expect(entry.at).toBeInstanceOf(Date)
    expect(entry.at.getTime()).toBe(at.getTime())
    // The same Date object referenced twice is revived at both paths.
    expect(restored.lastMessage.at).toBeInstanceOf(Date)
    expect(entry.credits).toBe(3)
  })

  it("leaves ISO-looking strings that were strings alone", () => {
    const value = { title: "2026-11-27T10:00:00.000Z", at: new Date(0) }
    const restored = deserializePersistedCache<{ title: unknown; at: unknown }>(
      serializePersistedCache(value)
    )
    expect(restored.title).toBe("2026-11-27T10:00:00.000Z")
    expect(restored.at).toBeInstanceOf(Date)
  })

  it("reads a plain JSON cache written before the format existed", () => {
    expect(deserializePersistedCache('{"a":1}')).toEqual({ a: 1 })
  })

  it("keeps an invalid Date as JSON null, like JSON does", () => {
    const restored = deserializePersistedCache<{ at: unknown }>(
      serializePersistedCache({ at: new Date(Number.NaN) })
    )
    expect(restored.at).toBeNull()
  })
})
