import { describe, expect, it } from "vitest"
import {
  MIN_SUMMARIZABLE_LIVE_SESSION_MS,
  MIN_SUMMARIZABLE_TRANSCRIPT_CHARS,
  shouldPollForLiveSessionSummary,
} from "./LiveModeContext"

describe("shouldPollForLiveSessionSummary", () => {
  it("does not poll when the live session has no transcript text", () => {
    expect(
      shouldPollForLiveSessionSummary([], MIN_SUMMARIZABLE_LIVE_SESSION_MS)
    ).toBe(false)

    expect(
      shouldPollForLiveSessionSummary(
        [{ role: "user", text: "   ", timestamp: 1 }],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS
      )
    ).toBe(false)
  })

  it("does not poll for a too-short live session", () => {
    expect(
      shouldPollForLiveSessionSummary(
        [
          {
            role: "user",
            text: "This is enough transcript text.",
            timestamp: 1,
          },
        ],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS - 1
      )
    ).toBe(false)
  })

  it("polls when the live session has enough duration and transcript text", () => {
    expect(
      shouldPollForLiveSessionSummary(
        [
          {
            role: "user",
            text: "hello".padEnd(MIN_SUMMARIZABLE_TRANSCRIPT_CHARS, "!"),
            timestamp: 1,
          },
        ],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS
      )
    ).toBe(true)
  })
})
