import { describe, expect, it } from "vitest"
import { featuresAnswer, featuresLoaded } from "./useFeatures"

describe("featuresLoaded", () => {
  it("is false until the query has settled", () => {
    expect(featuresLoaded({ isSuccess: false })).toBe(false)
  })

  it("is false for the empty map a failed request falls back to", () => {
    expect(featuresLoaded({ isSuccess: true, data: { features: {} } })).toBe(
      false
    )
  })

  it("is true for a real answer, whatever a given flag says", () => {
    expect(
      featuresLoaded({
        isSuccess: true,
        data: { features: { code_task_repo_urls: true } },
      })
    ).toBe(true)
  })
})

describe("featuresAnswer", () => {
  const mountedAt = 1_000_000
  const at = (
    updatedAt: number,
    now = mountedAt + 1_000,
    busy = false,
    { empty = false, exhausted = false } = {}
  ) => featuresAnswer({ busy, empty, exhausted, updatedAt, mountedAt, now })

  it("waits while the flags are loading or refetching", () => {
    expect(at(mountedAt + 500, mountedAt + 1_000, true)).toBe("waiting")
  })

  it("does not take last session's restored answer as current", () => {
    // Restored from the persisted cache an hour ago, idle: not settled yet.
    expect(at(mountedAt - 60 * 60 * 1000)).toBe("waiting")
  })

  it("accepts an answer fetched since mount", () => {
    expect(at(mountedAt + 200, mountedAt + 60 * 60 * 1000)).toBe("current")
  })

  it("accepts a still-fresh answer that will get no refetch", () => {
    expect(at(mountedAt - 5_000)).toBe("current")
  })

  // DITTO-3012: a failed request caches the fallback's empty map as a
  // success stamped now, which the time rule alone accepts as current.
  it("never takes a failed request's empty map, fetched since mount, as current", () => {
    expect(at(mountedAt + 200, mountedAt + 300, false, { empty: true })).toBe(
      "waiting"
    )
    expect(at(mountedAt - 5_000, mountedAt, false, { empty: true })).toBe(
      "waiting"
    )
  })

  it("calls an empty map unreadable only once its re-reads are spent", () => {
    expect(
      at(mountedAt + 200, mountedAt + 300, false, {
        empty: true,
        exhausted: true,
      })
    ).toBe("unreadable")
    // A re-read in flight is still worth waiting for.
    expect(
      at(mountedAt + 200, mountedAt + 300, true, {
        empty: true,
        exhausted: true,
      })
    ).toBe("waiting")
  })

  it("a real map is current even after an earlier failure spent the re-reads", () => {
    expect(
      at(mountedAt + 200, mountedAt + 300, false, { exhausted: true })
    ).toBe("current")
  })
})
