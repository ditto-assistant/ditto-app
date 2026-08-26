import { describe, expect, it } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import type { Memory } from "@/types/memory"
import { buildChatTimeline, shouldToastFailedMessage } from "./chatTimeline"

const memory = (id: string, timestamp: string): Memory => ({
  id,
  timestamp: new Date(timestamp),
})

const failed = (
  id: string,
  createdAt: string,
  failedAt = createdAt,
  updatedAt = failedAt
): ChatSocketEvent => ({
  type: "message",
  id,
  messageID: id,
  status: "failed",
  authorUID: "user-1",
  content: `prompt ${id}`,
  createdAt,
  updatedAt,
  failedAt,
  topic: "",
  eventID: "",
  clientMessageID: "",
  streamID: "",
  graphID: "",
  threadID: "",
  seq: 0,
  sequence: 0,
  agentID: "main",
  agentTitle: "",
  role: "user",
  metadata: {},
  error: "saved for retry",
})

describe("buildChatTimeline", () => {
  it("keeps a weeks-old failed prompt between the conversations around it", () => {
    const timeline = buildChatTimeline(
      [
        memory("completed-old", "2026-08-01T10:00:00.000Z"),
        memory("completed-new", "2026-08-25T10:00:00.000Z"),
      ],
      [failed("failed-middle", "2026-08-08T10:00:00.000Z")]
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:completed-old",
      "failed:failed-middle",
      "memory:completed-new",
    ])
  })

  it("uses createdAt even when a historical failure was updated recently", () => {
    const timeline = buildChatTimeline(
      [memory("yesterday", "2026-08-25T10:00:00.000Z")],
      [
        failed(
          "old-failure",
          "2026-08-01T10:00:00.000Z",
          "2026-08-01T10:00:03.000Z",
          "2026-08-26T10:00:00.000Z"
        ),
      ]
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "failed:old-failure",
      "memory:yesterday",
    ])
  })
})

describe("shouldToastFailedMessage", () => {
  const now = Date.parse("2026-08-26T12:00:00.000Z")

  it("toasts a failure that just happened", () => {
    expect(
      shouldToastFailedMessage(
        failed("fresh", "2026-08-26T11:59:30.000Z", "2026-08-26T11:59:30.000Z"),
        "user-1",
        now
      )
    ).toBe(true)
  })

  it("toasts when retrying an old prompt fails again now", () => {
    expect(
      shouldToastFailedMessage(
        failed(
          "retried",
          "2026-08-01T10:00:00.000Z",
          "2026-08-26T11:59:30.000Z",
          "2026-08-26T11:59:30.000Z"
        ),
        "user-1",
        now
      )
    ).toBe(true)
  })

  it("silently restores a historical failure during replay", () => {
    expect(
      shouldToastFailedMessage(
        failed("historical", "2026-08-01T10:00:00.000Z"),
        "user-1",
        now
      )
    ).toBe(false)
  })

  it("does not infer a failure transition from updatedAt", () => {
    expect(
      shouldToastFailedMessage(
        {
          ...failed(
            "missing-failed-at",
            "2026-08-01T10:00:00.000Z",
            "",
            "2026-08-26T11:59:30.000Z"
          ),
        },
        "user-1",
        now
      )
    ).toBe(false)
  })

  it("never toasts another user's failed prompt", () => {
    expect(
      shouldToastFailedMessage(
        { ...failed("peer", "2026-08-26T11:59:30.000Z"), authorUID: "peer" },
        "user-1",
        now
      )
    ).toBe(false)
  })
})
