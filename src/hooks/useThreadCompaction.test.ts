import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatSocketEventSchema } from "@/api/chatSocket"
import {
  type ThreadCompaction,
  threadCompactionKey,
} from "@/api/threadCompaction"
import { queryClient } from "@/lib/queryClient"
import {
  COMPACTION_LIVE_TERMINAL_TTL_MS,
  handleCompactionStatusEvent,
  liveCompactionByThread,
  resetLiveCompactionForTests,
} from "./useThreadCompaction"

vi.mock("@/lib/chat-scroll", () => ({
  captureChatScrollState: vi.fn(() => null),
  restoreReaderScrollAfterLayout: vi.fn(),
}))

function frame(partial: Record<string, unknown>) {
  return ChatSocketEventSchema.parse({
    type: "compaction.status",
    topic: "user:u1",
    eventID: "1",
    ...partial,
  })
}

const uid = "u1"
const cacheKey = [...threadCompactionKey("main"), uid]

describe("handleCompactionStatusEvent", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetLiveCompactionForTests()
    queryClient.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("tracks pending → running progress per thread from the data payload", () => {
    handleCompactionStatusEvent(
      frame({
        status: "pending",
        agentID: "main",
        data: { sessionID: "main", status: "pending", rawBufferCount: 12 },
      })
    )
    expect(liveCompactionByThread().main).toMatchObject({
      status: "pending",
      pairs: 12,
    })
    handleCompactionStatusEvent(
      frame({
        status: "running",
        agentID: "main",
        data: { sessionID: "main", status: "running", rawBufferCount: 12 },
      })
    )
    expect(liveCompactionByThread().main.status).toBe("running")
    // A non-terminal phase never expires on its own.
    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS * 2)
    expect(liveCompactionByThread().main.status).toBe("running")
  })

  it("falls back to the envelope thread id and status when data is absent", () => {
    handleCompactionStatusEvent(
      frame({ status: "pending", threadID: "thread-9", agentID: "thread-9" })
    )
    expect(liveCompactionByThread()["thread-9"]).toMatchObject({
      status: "pending",
      pairs: 0,
    })
  })

  it("ignores frames without a thread or with an unknown status", () => {
    handleCompactionStatusEvent(frame({ status: "pending" }))
    handleCompactionStatusEvent(
      frame({
        status: "exploded",
        agentID: "main",
        data: { status: "exploded" },
      })
    )
    expect(liveCompactionByThread()).toEqual({})
  })

  it("writes the completed state into the compaction cache and expires the live entry", () => {
    queryClient.setQueryData<ThreadCompaction>(cacheKey, {
      threadID: "main",
      status: "idle",
      rawBufferCount: 12,
      triggerThreshold: 12,
      keepCount: 5,
      lastCompactedAt: null,
      compactedState: null,
    })
    handleCompactionStatusEvent(
      frame({
        status: "completed",
        agentID: "main",
        data: {
          sessionID: "main",
          status: "completed",
          foldedPairs: 12,
          rawBufferCount: 5,
          lastCompactedAt: "2026-09-06T10:00:00Z",
          compactedState: {
            currentObjective: "Plan the trip",
            knowledgeDiff: "Dates fixed",
            activeConstraints: "Budget 2k",
            summary: "We planned a trip.",
          },
        },
      })
    )
    expect(liveCompactionByThread().main).toMatchObject({
      status: "completed",
      pairs: 12,
    })
    const cached = queryClient.getQueryData<ThreadCompaction>(cacheKey)
    expect(cached?.compactedState?.summary).toBe("We planned a trip.")
    expect(cached?.rawBufferCount).toBe(5)
    expect(cached?.lastCompactedAt).toBe("2026-09-06T10:00:00Z")
    expect(cached?.status).toBe("idle")

    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS + 10)
    expect(liveCompactionByThread().main).toBeUndefined()
  })

  it("does not overwrite a cached summary when a completed frame carries none", () => {
    queryClient.setQueryData<ThreadCompaction>(cacheKey, {
      threadID: "main",
      status: "idle",
      rawBufferCount: 5,
      triggerThreshold: 12,
      keepCount: 5,
      lastCompactedAt: "2026-09-06T09:00:00Z",
      compactedState: {
        currentObjective: "keep",
        knowledgeDiff: "",
        activeConstraints: "",
        summary: "",
      },
    })
    handleCompactionStatusEvent(
      frame({
        status: "failed",
        agentID: "main",
        data: { sessionID: "main", status: "failed", rawBufferCount: 12 },
      })
    )
    expect(
      queryClient.getQueryData<ThreadCompaction>(cacheKey)?.compactedState
        ?.currentObjective
    ).toBe("keep")
    expect(liveCompactionByThread().main.status).toBe("failed")
  })

  it("keeps a newer pass alive when an older terminal timer fires", () => {
    handleCompactionStatusEvent(
      frame({
        status: "completed",
        agentID: "main",
        data: { sessionID: "main", status: "completed", foldedPairs: 12 },
      })
    )
    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS - 100)
    handleCompactionStatusEvent(
      frame({
        status: "pending",
        agentID: "main",
        data: { sessionID: "main", status: "pending", rawBufferCount: 12 },
      })
    )
    vi.advanceTimersByTime(200)
    expect(liveCompactionByThread().main.status).toBe("pending")
  })
})
