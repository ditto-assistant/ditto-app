import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatSocketEventSchema } from "@/api/chatSocket"
import {
  type ThreadCompactions,
  threadCompactionsKey,
} from "@/api/threadCompaction"
import { queryClient } from "@/lib/queryClient"
import {
  COMPACTION_LIVE_TERMINAL_TTL_MS,
  handleCompactionStatusEvent as handleEvent,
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
const handleCompactionStatusEvent = (event: ReturnType<typeof frame>) =>
  handleEvent(event, uid)
const cacheKey = [...threadCompactionsKey("main"), uid]
const state = {
  currentObjective: "Plan the trip",
  knowledgeDiff: "Dates fixed",
  activeConstraints: "Budget 2k",
  summary: "We planned a trip.",
}

describe("handleCompactionStatusEvent", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetLiveCompactionForTests()
    flush()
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
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])]
    ).toMatchObject({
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
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])].status
    ).toBe("running")
    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS * 2)
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])].status
    ).toBe("running")
  })

  it("keeps a turn-scope pass on the live indicator and out of the history cache", () => {
    queryClient.setQueryData<ThreadCompactions>(cacheKey, {
      threadID: "main",
      items: [],
    })
    handleCompactionStatusEvent(
      frame({
        status: "running",
        agentID: "main",
        data: {
          sessionID: "main",
          status: "running",
          scope: "turn",
          stage: "fold",
          foldedPairs: 4,
        },
      })
    )
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])]
    ).toMatchObject({
      status: "running",
      scope: "turn",
      pairs: 4,
    })
    handleCompactionStatusEvent(
      frame({
        status: "completed",
        agentID: "main",
        data: {
          sessionID: "main",
          status: "completed",
          scope: "turn",
          stage: "fold",
          foldedPairs: 4,
          compactedState: state,
        },
      })
    )
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])]
    ).toMatchObject({
      status: "completed",
      scope: "turn",
    })
    // Nothing durable changed: no entry, and the cache is untouched.
    expect(
      queryClient.getQueryData<ThreadCompactions>(cacheKey)?.items
    ).toEqual([])
    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS + 1)
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])]
    ).toBeUndefined()
  })

  it("falls back to the envelope thread id and status when data is absent", () => {
    handleCompactionStatusEvent(
      frame({ status: "pending", threadID: "thread-9", agentID: "thread-9" })
    )
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "thread-9"])]
    ).toMatchObject({
      status: "pending",
      pairs: 0,
    })
  })

  it("ignores frames without a thread or with an unknown status", () => {
    handleCompactionStatusEvent(frame({ status: "pending" }))
    flush()
    handleCompactionStatusEvent(
      frame({
        status: "exploded",
        agentID: "main",
        data: { status: "exploded" },
      })
    )
    flush()
    expect(liveCompactionByThread()).toEqual({})
  })

  it("prepends the completed pass to the history cache and expires the live entry", () => {
    queryClient.setQueryData<ThreadCompactions>(cacheKey, {
      threadID: "main",
      items: [
        {
          id: 7,
          createdAt: "2026-09-06T09:00:00Z",
          foldedPairs: 12,
          anchorPairID: "pair-12",
          anchorTimestamp: "2026-09-06T08:59:00Z",
          compactedState: { ...state, currentObjective: "older" },
        },
      ],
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
          compactionID: 8,
          anchorPairID: "pair-19",
          anchorTimestamp: "2026-09-06T09:59:00Z",
          lastCompactedAt: "2026-09-06T10:00:00Z",
          compactedState: state,
        },
      })
    )
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])]
    ).toMatchObject({
      status: "completed",
      pairs: 12,
    })
    const cached = queryClient.getQueryData<ThreadCompactions>(cacheKey)
    expect(cached?.items.map((item) => item.id)).toEqual([8, 7])
    expect(cached?.items[0]).toMatchObject({
      anchorPairID: "pair-19",
      anchorTimestamp: "2026-09-06T09:59:00Z",
      createdAt: "2026-09-06T10:00:00Z",
      compactedState: state,
    })

    // Replaying the same completed frame must not duplicate the row.
    handleCompactionStatusEvent(
      frame({
        status: "completed",
        agentID: "main",
        data: {
          sessionID: "main",
          status: "completed",
          compactionID: 8,
          compactedState: state,
        },
      })
    )
    flush()
    expect(
      queryClient.getQueryData<ThreadCompactions>(cacheKey)?.items.length
    ).toBe(2)

    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS + 10)
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])]
    ).toBeUndefined()
  })

  it("leaves the history alone on failure", () => {
    queryClient.setQueryData<ThreadCompactions>(cacheKey, {
      threadID: "main",
      items: [
        {
          id: 1,
          createdAt: "2026-09-06T09:00:00Z",
          foldedPairs: 12,
          anchorPairID: "",
          anchorTimestamp: null,
          compactedState: state,
        },
      ],
    })
    handleCompactionStatusEvent(
      frame({
        status: "failed",
        agentID: "main",
        data: { sessionID: "main", status: "failed", rawBufferCount: 12 },
      })
    )
    flush()
    expect(
      queryClient.getQueryData<ThreadCompactions>(cacheKey)?.items.length
    ).toBe(1)
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])].status
    ).toBe("failed")
  })

  it("keeps a newer pass alive when an older terminal timer fires", () => {
    handleCompactionStatusEvent(
      frame({
        status: "completed",
        agentID: "main",
        data: { sessionID: "main", status: "completed", foldedPairs: 12 },
      })
    )
    flush()
    vi.advanceTimersByTime(COMPACTION_LIVE_TERMINAL_TTL_MS - 100)
    flush()
    handleCompactionStatusEvent(
      frame({
        status: "pending",
        agentID: "main",
        data: { sessionID: "main", status: "pending", rawBufferCount: 12 },
      })
    )
    flush()
    vi.advanceTimersByTime(200)
    flush()
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])].status
    ).toBe("pending")
  })
})

describe("compaction scope isolation", () => {
  beforeEach(() => {
    queryClient.clear()
    resetLiveCompactionForTests()
    flush()
  })
  afterEach(() => resetLiveCompactionForTests())
  it("updates only the socket account, graph and thread, including replay", () => {
    const scopes = ["u1", "u2"].flatMap((user) =>
      ["", "org-a", "org-b"].flatMap((kg) =>
        [
          "main",
          "agent-a-main",
          "agent-a-thread",
          "agent-b-main",
          "agent-b-thread",
        ].map((thread) => ({ user, kg, thread }))
      )
    )
    for (const x of scopes)
      queryClient.setQueryData(
        [...threadCompactionsKey(x.thread, x.kg), x.user],
        { threadID: x.thread, items: [] }
      )
    const event = frame({
      graphID: "org-a",
      threadID: "agent-a-thread",
      status: "completed",
      data: {
        sessionID: "agent-a-thread",
        status: "completed",
        compactionID: 42,
        compactedState: state,
      },
    })
    handleEvent(event, "u1")
    flush()
    handleEvent(event, "u1")
    flush()
    for (const x of scopes) {
      const expected =
        x.user === "u1" && x.kg === "org-a" && x.thread === "agent-a-thread"
      expect(
        queryClient.getQueryData<ThreadCompactions>([
          ...threadCompactionsKey(x.thread, x.kg),
          x.user,
        ])?.items.length
      ).toBe(expected ? 1 : 0)
    }
    expect(Object.keys(liveCompactionByThread())).toEqual([
      JSON.stringify(["u1", "org-a", "agent-a-thread"]),
    ])
  })
  it("routes canonical personal Main to the same scope as its blank alias", () => {
    queryClient.setQueryData(cacheKey, { threadID: "main", items: [] })
    handleEvent(
      frame({
        graphID: "user_memories_u1",
        threadID: "main",
        status: "completed",
        data: { compactionID: 51, compactedState: state },
      }),
      uid
    )
    flush()
    expect(
      queryClient
        .getQueryData<ThreadCompactions>(cacheKey)
        ?.items.map((x) => x.id)
    ).toEqual([51])
    expect(
      liveCompactionByThread()[JSON.stringify([uid, "", "main"])].status
    ).toBe("completed")
  })
  it("drops an old account socket event and never invents a durable zero-id marker", () => {
    queryClient.setQueryData(cacheKey, { threadID: "main", items: [] })
    const event = frame({
      threadID: "main",
      status: "completed",
      data: { compactedState: state },
    })
    handleEvent(event, "u2")
    flush()
    expect(liveCompactionByThread()).toEqual({})
    handleEvent(event, "u1")
    flush()
    handleEvent(event, "u1")
    flush()
    expect(
      queryClient.getQueryData<ThreadCompactions>(cacheKey)?.items
    ).toEqual([])
  })
})
