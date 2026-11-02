import { describe, expect, it } from "vitest"
import {
  DAY_IN_SECONDS,
  getAuthorizationDurationSeconds,
  HOUR_IN_SECONDS,
} from "./oauthAuthorizationDuration"

describe("getAuthorizationDurationSeconds", () => {
  it("returns the fixed preset durations", () => {
    expect(getAuthorizationDurationSeconds("24-hours", 0, "days")).toBe(
      DAY_IN_SECONDS
    )
    expect(getAuthorizationDurationSeconds("7-days", 0, "days")).toBe(
      7 * DAY_IN_SECONDS
    )
  })

  it("supports custom durations in hours and days", () => {
    expect(getAuthorizationDurationSeconds("custom", 12, "hours")).toBe(
      12 * HOUR_IN_SECONDS
    )
    expect(getAuthorizationDurationSeconds("custom", 14, "days")).toBe(
      14 * DAY_IN_SECONDS
    )
  })

  it("rejects invalid or out-of-range custom durations", () => {
    expect(getAuthorizationDurationSeconds("custom", 0, "hours")).toBeNull()
    expect(getAuthorizationDurationSeconds("custom", 1.5, "days")).toBeNull()
    expect(getAuthorizationDurationSeconds("custom", 721, "hours")).toBeNull()
    expect(getAuthorizationDurationSeconds("custom", 31, "days")).toBeNull()
  })
})
