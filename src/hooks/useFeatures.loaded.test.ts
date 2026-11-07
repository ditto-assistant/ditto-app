import { describe, expect, it } from "vitest"
import { featuresAnswerCurrent, featuresLoaded } from "./useFeatures"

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

describe("featuresAnswerCurrent", () => {
  const mountedAt = 1_000_000
  const at = (updatedAt: number, now = mountedAt + 1_000, busy = false) =>
    featuresAnswerCurrent({ busy, updatedAt, mountedAt, now })

  it("waits while the flags are loading or refetching", () => {
    expect(at(mountedAt + 500, mountedAt + 1_000, true)).toBe(false)
  })

  it("does not take last session's restored answer as current", () => {
    // Restored from the persisted cache an hour ago, idle: not settled yet.
    expect(at(mountedAt - 60 * 60 * 1000)).toBe(false)
  })

  it("accepts an answer fetched since mount", () => {
    expect(at(mountedAt + 200, mountedAt + 60 * 60 * 1000)).toBe(true)
  })

  it("accepts a still-fresh answer that will get no refetch", () => {
    expect(at(mountedAt - 5_000)).toBe(true)
  })
})
