import { describe, expect, it, vi } from "vitest"
import {
  deserializePersistedCache,
  serializePersistedCache,
  serializeQuerySnapshot,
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

  it("restores Dates inside a value a nested toJSON() returns", () => {
    const at = new Date("2026-11-27T10:00:00.000Z")
    const value = {
      entry: { toJSON: () => ({ meta: { at }, label: "x" }) },
    }
    const restored = deserializePersistedCache<{
      entry: { meta: { at: unknown }; label: string }
    }>(serializePersistedCache(value))
    expect(restored.entry.meta.at).toBeInstanceOf(Date)
    expect((restored.entry.meta.at as Date).getTime()).toBe(at.getTime())
    expect(restored.entry.label).toBe("x")
  })

  it("restores Dates inside a value the root toJSON() returns", () => {
    const at = new Date("2026-11-27T10:00:00.000Z")
    const restored = deserializePersistedCache<{ list: { at: unknown }[] }>(
      serializePersistedCache({ toJSON: () => ({ list: [{ at }] }) })
    )
    expect(restored.list[0].at).toBeInstanceOf(Date)
    expect((restored.list[0].at as Date).getTime()).toBe(at.getTime())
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

describe("cooperative query snapshots", () => {
  it("matches DPC1 for nested dates, separators, and repeated values", async () => {
    const entry = {
      data: [new Date(4000), { toJSON: () => ({ d: new Date(99) }) }],
      title: '😃 "queries":[]\\n',
    }
    const client = {
      timestamp: 1,
      buster: "b",
      clientState: { mutations: [], queries: [entry, null, entry] },
    }
    expect(await serializeQuerySnapshot(client, () => true)).toEqual(
      serializePersistedCache(client)
    )
    const extra = { ...client, meta: { queries: [] } }
    expect(await serializeQuerySnapshot(extra, () => true)).toEqual(
      serializePersistedCache(extra)
    )
  })
  it("abandons work on account change between slices", async () => {
    const later = vi.fn(() => 2)
    let time = 0
    const clock = vi.spyOn(performance, "now").mockImplementation(() => time)
    const queries = [
      {
        get data() {
          time = 6
          return 1
        },
      },
      {
        get data() {
          return later()
        },
      },
    ]
    const yieldTask = vi.fn(async () => {})
    try {
      expect(
        await serializeQuerySnapshot(
          { clientState: { queries } },
          () => false,
          yieldTask
        )
      ).toBe("")
      expect(yieldTask).toHaveBeenCalledOnce()
      expect(later).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })
})
