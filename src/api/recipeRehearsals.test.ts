import { describe, expect, it } from "vitest"
import {
  isRehearsalPollRetryable,
  isRehearsalUnavailable,
} from "./recipeRehearsals"

const httpError = (status: number, code?: string) =>
  new Error("request failed", { cause: { status, code } })

describe("a failed poll of a try", () => {
  it("is asked again when the failure may pass", () => {
    expect(isRehearsalPollRetryable(new TypeError("Failed to fetch"))).toBe(
      true
    )
    expect(isRehearsalPollRetryable(httpError(502))).toBe(true)
    expect(isRehearsalPollRetryable(httpError(429))).toBe(true)
  })

  it("is final when the try is gone or trying is off", () => {
    expect(isRehearsalPollRetryable(httpError(404))).toBe(false)
    expect(isRehearsalPollRetryable(httpError(403))).toBe(false)
    // An older backend with no such route.
    expect(isRehearsalUnavailable(httpError(405))).toBe(true)
  })
})
