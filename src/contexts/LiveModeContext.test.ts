import { describe, expect, it } from "vitest"
import {
  type LiveClientMessage,
  MAX_PENDING_CLIENT_MESSAGES,
  MIN_SUMMARIZABLE_LIVE_SESSION_MS,
  MIN_SUMMARIZABLE_TRANSCRIPT_CHARS,
  queuePendingLiveClientMessage,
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

describe("queuePendingLiveClientMessage", () => {
  it("bounds queued websocket messages and drops stale audio first", () => {
    const pendingMessages: LiveClientMessage[] = [{ type: "activity_start" }]

    for (let i = 0; i < MAX_PENDING_CLIENT_MESSAGES; i++) {
      queuePendingLiveClientMessage(pendingMessages, {
        type: "audio",
        data: String(i),
      })
    }

    expect(pendingMessages).toHaveLength(MAX_PENDING_CLIENT_MESSAGES)
    expect(pendingMessages[0]).toEqual({ type: "activity_start" })

    const audioMessages = pendingMessages.filter(
      (message): message is Extract<LiveClientMessage, { type: "audio" }> =>
        message.type === "audio"
    )
    expect(audioMessages[0]?.data).toBe("1")
    expect(audioMessages.at(-1)?.data).toBe(
      String(MAX_PENDING_CLIENT_MESSAGES - 1)
    )
  })

  it("drops the oldest queued message when no audio can be evicted", () => {
    const pendingMessages: LiveClientMessage[] = Array.from(
      { length: MAX_PENDING_CLIENT_MESSAGES },
      (_, index) =>
        index % 2 === 0
          ? { type: "activity_start" as const }
          : { type: "activity_end" as const }
    )

    queuePendingLiveClientMessage(pendingMessages, { type: "activity_end" })

    expect(pendingMessages).toHaveLength(MAX_PENDING_CLIENT_MESSAGES)
    expect(pendingMessages.at(-1)).toEqual({ type: "activity_end" })
  })
})
