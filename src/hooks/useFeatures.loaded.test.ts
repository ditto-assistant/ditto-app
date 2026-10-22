import { describe, expect, it } from "vitest"
import { featuresLoaded } from "./useFeatures"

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
