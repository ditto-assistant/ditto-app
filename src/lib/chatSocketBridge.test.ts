import { describe, expect, it, vi } from "vitest"
import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  threadTopic,
  userStreamTopic,
  userTopic,
} from "@/api/chatSocket"
import {
  activeThreadChatTopic,
  applyQueueMessageEvent,
  applyQueueMessages,
  applyQueueSummary,
  type ChatBridgeScope,
  chatEventInvalidations,
  chatHistoryToQueueState,
  chatQueueKey,
  type ComposerScope,
  countQueuedMessages,
  countRunningMessages,
  dropQueueRowForFinishedStream,
  eventTargetsScope,
  isPairFinalizedEvent,
  kgOwnerUid,
  MAIN_SESSION_ID,
  planQueueMessage,
  planQueueSnapshot,
  planStreamEvent,
  promptStatusAttribution,
  promptStatusComposerIntent,
  promptStatusIsStreaming,
  promptStatusThreadWaiting,
} from "./chatSocketBridge"

// Mirror the socket layer: mocks keep module-scope firebase/fetch inert.
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

function event(partial: Record<string, unknown>): ChatSocketEvent {
  return ChatSocketEventSchema.parse(partial)
}

const SELF = "self-uid"
const OWNER = "owner-uid"

function scope(overrides: Partial<ChatBridgeScope> = {}): ChatBridgeScope {
  return {
    selfUid: SELF,
    kgID: "",
    sessionId: MAIN_SESSION_ID,
    hasActivePendingMessage: false,
    ...overrides,
  }
}

const mainThreadTopic = threadTopic(SELF, MAIN_SESSION_ID)

describe("kgOwnerUid", () => {
  it("maps the main graph (empty kgID) to self", () => {
    expect(kgOwnerUid("", SELF)).toBe(SELF)
  })

  it("extracts the owner from user_memories_<uid>", () => {
    expect(kgOwnerUid(`user_memories_${OWNER}`, SELF)).toBe(OWNER)
  })

  it("extracts the owner from app_<id>_<uid>", () => {
    expect(kgOwnerUid(`app_feedback-triager_${OWNER}`, SELF)).toBe(OWNER)
  })

  it("takes the LAST segment when the app id contains underscores", () => {
    expect(kgOwnerUid(`app_my_cool_app_${OWNER}`, SELF)).toBe(OWNER)
  })

  it("falls back to self for degenerate prefixes", () => {
    expect(kgOwnerUid("user_memories_", SELF)).toBe(SELF)
    expect(kgOwnerUid("app_", SELF)).toBe(SELF)
    expect(kgOwnerUid("something-else", SELF)).toBe(SELF)
  })
})

describe("activeThreadChatTopic", () => {
  it("uses the 'main' session id when no thread is active", () => {
    expect(activeThreadChatTopic("", SELF, null)).toBe(mainThreadTopic)
  })

  it("namespaces the topic by the kg owner, not the viewer", () => {
    expect(activeThreadChatTopic(`user_memories_${OWNER}`, SELF, "t-1")).toBe(
      threadTopic(OWNER, "t-1")
    )
  })
})

describe("promptStatusIsStreaming", () => {
  it("reads isStreaming from the data payload", () => {
    expect(
      promptStatusIsStreaming(
        event({ type: "prompt.status", data: { isStreaming: false } })
      )
    ).toBe(false)
    expect(
      promptStatusIsStreaming(
        event({ type: "prompt.status", data: { isStreaming: true } })
      )
    ).toBe(true)
  })

  it("falls back to metadata and null when absent", () => {
    expect(
      promptStatusIsStreaming(
        event({ type: "prompt.status", metadata: { isStreaming: false } })
      )
    ).toBe(false)
    expect(promptStatusIsStreaming(event({ type: "prompt.status" }))).toBe(null)
  })
})

describe("promptStatusAttribution", () => {
  it("reads authorUID + sessionID from the data payload", () => {
    expect(
      promptStatusAttribution(
        event({
          type: "prompt.status",
          data: { authorUID: OWNER, sessionID: "t-1" },
        })
      )
    ).toEqual({ authorUID: OWNER, sessionID: "t-1" })
  })

  it("falls back to metadata per-field", () => {
    expect(
      promptStatusAttribution(
        event({
          type: "prompt.status",
          data: { authorUID: OWNER },
          metadata: { sessionID: "t-1", authorUID: "shadowed" },
        })
      )
    ).toEqual({ authorUID: OWNER, sessionID: "t-1" })
  })

  it("returns empty strings when attribution is absent or malformed", () => {
    expect(promptStatusAttribution(event({ type: "prompt.status" }))).toEqual({
      authorUID: "",
      sessionID: "",
    })
    expect(
      promptStatusAttribution(
        event({
          type: "prompt.status",
          data: { authorUID: 7, sessionID: ["t-1"] },
        })
      )
    ).toEqual({ authorUID: "", sessionID: "" })
  })
})

describe("promptStatusComposerIntent", () => {
  function composerScope(
    overrides: Partial<ComposerScope> = {}
  ): ComposerScope {
    return { selfUid: SELF, sessionId: MAIN_SESSION_ID, ...overrides }
  }

  function promptStatus(data: Record<string, unknown>): ChatSocketEvent {
    return event({ type: "prompt.status", data })
  }

  it("locks on a same-session self-authored running stream", () => {
    expect(
      promptStatusComposerIntent(
        promptStatus({
          isStreaming: true,
          authorUID: SELF,
          sessionID: MAIN_SESSION_ID,
        }),
        composerScope()
      )
    ).toBe(true)
  })

  it("unlocks on a same-session self-authored finished stream", () => {
    expect(
      promptStatusComposerIntent(
        promptStatus({
          isStreaming: false,
          authorUID: SELF,
          sessionID: MAIN_SESSION_ID,
        }),
        composerScope()
      )
    ).toBe(false)
  })

  it("ignores another member's stream in a shared graph", () => {
    for (const isStreaming of [true, false]) {
      expect(
        promptStatusComposerIntent(
          promptStatus({
            isStreaming,
            authorUID: OWNER,
            sessionID: MAIN_SESSION_ID,
          }),
          composerScope()
        )
      ).toBe(null)
    }
  })

  it("ignores the user's own stream in a DIFFERENT session", () => {
    expect(
      promptStatusComposerIntent(
        promptStatus({
          isStreaming: true,
          authorUID: SELF,
          sessionID: "other-thread",
        }),
        composerScope()
      )
    ).toBe(null)
  })

  it("treats missing attribution as user-wide status (poll parity)", () => {
    expect(
      promptStatusComposerIntent(
        promptStatus({ isStreaming: true }),
        composerScope()
      )
    ).toBe(true)
  })

  it("ignores non-prompt.status events, missing isStreaming, and signed-out scopes", () => {
    expect(
      promptStatusComposerIntent(
        event({ type: "stream.start", data: { isStreaming: true } }),
        composerScope()
      )
    ).toBe(null)
    expect(
      promptStatusComposerIntent(
        event({ type: "prompt.status", data: { authorUID: SELF } }),
        composerScope()
      )
    ).toBe(null)
    expect(
      promptStatusComposerIntent(
        promptStatus({ isStreaming: true, authorUID: SELF }),
        composerScope({ selfUid: "" })
      )
    ).toBe(null)
  })
})

describe("isPairFinalizedEvent", () => {
  it("treats terminal message statuses as finalized", () => {
    for (const status of ["completed", "failed", "canceled"]) {
      expect(isPairFinalizedEvent(event({ type: "message", status }))).toBe(
        true
      )
    }
  })

  it("ignores queued/running message states", () => {
    for (const status of ["queued", "running", ""]) {
      expect(isPairFinalizedEvent(event({ type: "message", status }))).toBe(
        false
      )
    }
  })

  it("treats stream.done and stream.error as finalized", () => {
    expect(isPairFinalizedEvent(event({ type: "stream.done" }))).toBe(true)
    expect(isPairFinalizedEvent(event({ type: "stream.error" }))).toBe(true)
  })

  it("treats prompt.status as finalized only when isStreaming=false", () => {
    expect(
      isPairFinalizedEvent(
        event({ type: "prompt.status", data: { isStreaming: false } })
      )
    ).toBe(true)
    expect(
      isPairFinalizedEvent(
        event({ type: "prompt.status", data: { isStreaming: true } })
      )
    ).toBe(false)
    expect(isPairFinalizedEvent(event({ type: "prompt.status" }))).toBe(false)
  })

  it("ignores in-flight and bookkeeping events", () => {
    for (const type of [
      "ready",
      "keepalive",
      "subscribed",
      "stream.start",
      "stream.content",
      "queue.summary.snapshot",
      "queue.messages.snapshot",
      "error",
    ]) {
      expect(isPairFinalizedEvent(event({ type }))).toBe(false)
    }
  })
})

describe("eventTargetsScope", () => {
  it("accepts the user's own topic and the active thread topic", () => {
    expect(
      eventTargetsScope(
        event({ type: "message", topic: userTopic(SELF) }),
        scope()
      )
    ).toBe(true)
    expect(
      eventTargetsScope(
        event({ type: "message", topic: mainThreadTopic }),
        scope()
      )
    ).toBe(true)
  })

  it("rejects other threads' topics", () => {
    expect(
      eventTargetsScope(
        event({ type: "message", topic: threadTopic(SELF, "other-thread") }),
        scope()
      )
    ).toBe(false)
    expect(
      eventTargetsScope(
        event({ type: "message", topic: userTopic("someone-else") }),
        scope()
      )
    ).toBe(false)
  })

  it("resolves the thread topic through the kg owner", () => {
    const shared = scope({ kgID: `user_memories_${OWNER}`, sessionId: "t-1" })
    expect(
      eventTargetsScope(
        event({ type: "message", topic: threadTopic(OWNER, "t-1") }),
        shared
      )
    ).toBe(true)
    expect(
      eventTargetsScope(
        event({ type: "message", topic: threadTopic(SELF, "t-1") }),
        shared
      )
    ).toBe(false)
  })

  it("accepts topic-less frames only for sync.required", () => {
    expect(eventTargetsScope(event({ type: "sync.required" }), scope())).toBe(
      true
    )
    expect(eventTargetsScope(event({ type: "stream.done" }), scope())).toBe(
      false
    )
  })
})

describe("chatEventInvalidations", () => {
  const finalizedOnActiveThread = event({
    type: "message",
    topic: mainThreadTopic,
    status: "completed",
  })

  it("invalidates the active conversation feed + sessions on a finalized pair", () => {
    expect(chatEventInvalidations(finalizedOnActiveThread, scope())).toEqual([
      ["conversations", SELF, "", MAIN_SESSION_ID],
      ["sessions", ""],
    ])
  })

  it("keys the invalidations by the ACTIVE graph + thread", () => {
    const shared = scope({ kgID: `user_memories_${OWNER}`, sessionId: "t-9" })
    const finalized = event({
      type: "prompt.status",
      topic: threadTopic(OWNER, "t-9"),
      data: { isStreaming: false },
    })
    expect(chatEventInvalidations(finalized, shared)).toEqual([
      ["conversations", SELF, `user_memories_${OWNER}`, "t-9"],
      ["sessions", `user_memories_${OWNER}`],
    ])
  })

  it("is SUPPRESSED while this device has an active pending message", () => {
    expect(
      chatEventInvalidations(
        finalizedOnActiveThread,
        scope({ hasActivePendingMessage: true })
      )
    ).toEqual([])
  })

  it("rehydrates on sync.required (global and topic-scoped)", () => {
    expect(
      chatEventInvalidations(event({ type: "sync.required" }), scope())
    ).toHaveLength(2)
    expect(
      chatEventInvalidations(
        event({ type: "sync.required", topic: userTopic(SELF) }),
        scope()
      )
    ).toHaveLength(2)
    // sync.required for some other thread's topic is not our scope.
    expect(
      chatEventInvalidations(
        event({ type: "sync.required", topic: threadTopic(SELF, "other") }),
        scope()
      )
    ).toEqual([])
  })

  it("ignores non-finalizing events and foreign topics", () => {
    expect(
      chatEventInvalidations(
        event({ type: "stream.content", topic: mainThreadTopic }),
        scope()
      )
    ).toEqual([])
    expect(
      chatEventInvalidations(
        event({
          type: "message",
          status: "completed",
          topic: threadTopic(SELF, "other-thread"),
        }),
        scope()
      )
    ).toEqual([])
  })

  it("does nothing when signed out", () => {
    expect(
      chatEventInvalidations(finalizedOnActiveThread, scope({ selfUid: "" }))
    ).toEqual([])
  })
})

describe("promptStatusThreadWaiting", () => {
  it("maps a streaming status to its own session's waiting state", () => {
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: { isStreaming: true, sessionID: "t-1" },
        })
      )
    ).toEqual({ sessionId: "t-1", waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: { isStreaming: false, sessionID: "t-1" },
        })
      )
    ).toEqual({ sessionId: "t-1", waiting: false })
  })

  it("does NOT filter by author (background threads still light up)", () => {
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: { isStreaming: true, authorUID: OWNER, sessionID: "t-9" },
        })
      )
    ).toEqual({ sessionId: "t-9", waiting: true })
  })

  it("falls back to the thread topic's threadID, then main", () => {
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          topic: threadTopic(OWNER, "t-topic"),
          data: { isStreaming: true },
        })
      )
    ).toEqual({ sessionId: "t-topic", waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({ type: "prompt.status", data: { isStreaming: true } })
      )
    ).toEqual({ sessionId: MAIN_SESSION_ID, waiting: true })
  })

  it("ignores non-prompt.status and frames without a streaming flag", () => {
    expect(
      promptStatusThreadWaiting(event({ type: "stream.start" }))
    ).toBeNull()
    expect(
      promptStatusThreadWaiting(event({ type: "prompt.status" }))
    ).toBeNull()
  })
})

describe("planStreamEvent", () => {
  const mainStream = (type: string, extra: Record<string, unknown> = {}) =>
    event({ type, topic: threadTopic(SELF, MAIN_SESSION_ID), ...extra })

  it("returns none for non-stream frames and non-thread topics", () => {
    expect(planStreamEvent(event({ type: "message" }))).toEqual({
      kind: "none",
    })
    expect(
      planStreamEvent(event({ type: "stream.done", topic: userTopic(SELF) }))
    ).toEqual({ kind: "none" })
  })

  it("applies stream.start and every semantic render frame to the frame's session", () => {
    for (const type of [
      "stream.start",
      "stream.content",
      "chat.content",
      "reasoning.content",
      "tool.call.progress",
      "image.partial",
      "seed.memories",
      "pair.created",
    ]) {
      const frame = mainStream(type)
      expect(planStreamEvent(frame)).toEqual({
        kind: "apply",
        sessionId: MAIN_SESSION_ID,
        event: frame,
      })
    }
  })

  it("finalizes a stream's session in place on stream.done, carrying the pair id", () => {
    // Happy-path terminal → finalize IN PLACE keyed by the done frame's pair id.
    expect(
      planStreamEvent(mainStream("stream.done", { id: "pair-1" }))
    ).toEqual({
      kind: "finalize",
      sessionId: MAIN_SESSION_ID,
      pairID: "pair-1",
    })
    // A done frame with no pair id still routes to finalize (the store falls back
    // to the id captured from pair.created, else reports a miss to the caller).
    expect(planStreamEvent(mainStream("stream.done"))).toEqual({
      kind: "finalize",
      sessionId: MAIN_SESSION_ID,
      pairID: "",
    })
  })

  it("rehydrates a stream's session on a FAILED terminal (stream.error)", () => {
    expect(
      planStreamEvent(
        event({ type: "stream.error", topic: threadTopic(OWNER, "t-1") })
      )
    ).toEqual({ kind: "rehydrate", sessionId: "t-1" })
  })

  it("carries the resolved session id for a shared-graph thread", () => {
    const frame = event({
      type: "chat.content",
      topic: threadTopic(OWNER, "t-7"),
      content: "hi",
    })
    expect(planStreamEvent(frame)).toEqual({
      kind: "apply",
      sessionId: "t-7",
      event: frame,
    })
  })

  it("routes userstream frames by the explicit threadID, not the topic", () => {
    // Wave 3: the frame rides the ONE userstream topic (not a thread topic) and
    // names its thread via threadID — used to buffer background threads.
    const frame = event({
      type: "chat.content",
      topic: userStreamTopic(SELF),
      threadID: "t-42",
      content: "bg",
    })
    expect(planStreamEvent(frame)).toEqual({
      kind: "apply",
      sessionId: "t-42",
      event: frame,
    })
    expect(
      planStreamEvent(
        event({
          type: "stream.done",
          topic: userStreamTopic(SELF),
          threadID: "t-42",
          id: "pair-42",
        })
      )
    ).toEqual({ kind: "finalize", sessionId: "t-42", pairID: "pair-42" })
  })

  it("prefers threadID over the thread topic when both are present", () => {
    const frame = event({
      type: "chat.content",
      topic: threadTopic(OWNER, "t-topic"),
      threadID: "t-explicit",
    })
    expect(planStreamEvent(frame)).toEqual({
      kind: "apply",
      sessionId: "t-explicit",
      event: frame,
    })
  })
})

describe("chatQueueKey", () => {
  it("keys per agent", () => {
    expect(chatQueueKey("main")).toEqual(["chatQueue", "main"])
  })
})

describe("queue message counts", () => {
  const rows = [
    event({ type: "message", id: "a", status: "queued" }),
    event({ type: "message", id: "b", status: "running" }),
    event({ type: "message", id: "c", status: "queued" }),
    event({ type: "message", id: "d", status: "completed" }),
  ]
  it("counts queued and running rows", () => {
    expect(countQueuedMessages(rows)).toBe(2)
    expect(countRunningMessages(rows)).toBe(1)
  })
})

describe("applyQueueMessages", () => {
  it("builds fresh state from undefined and derives counts", () => {
    const items = [
      event({
        type: "message",
        id: "a",
        status: "queued",
        agentTitle: "Ditto",
      }),
      event({ type: "message", id: "b", status: "running" }),
    ]
    expect(applyQueueMessages(undefined, "main", items)).toEqual({
      agentID: "main",
      agentTitle: "Ditto",
      items,
      queuedCount: 1,
      runningCount: 1,
      lastActivityAt: "",
      terminalIdentities: [],
    })
  })

  it("dedupes by stable key, keeping the LAST status at the first position", () => {
    const first = event({ type: "message", id: "a", status: "queued" })
    const later = event({ type: "message", id: "a", status: "running" })
    const other = event({ type: "message", id: "b", status: "queued" })
    const result = applyQueueMessages(undefined, "main", [first, other, later])
    expect(result.items.map((m) => m.id)).toEqual(["a", "b"])
    expect(result.items[0].status).toBe("running")
    expect(result.queuedCount).toBe(1)
    expect(result.runningCount).toBe(1)
  })

  it("adopts snapshot rows while preserving lastActivityAt/title from prior", () => {
    const prior = applyQueueSummary(undefined, {
      agentID: "main",
      agentTitle: "Ditto",
      queuedCount: 5,
      runningCount: 0,
      lastActivityAt: "2026-07-03T00:00:00Z",
    })
    const result = applyQueueMessages(prior, "main", [
      event({ type: "message", id: "z", status: "queued" }),
    ])
    expect(result.items.map((m) => m.id)).toEqual(["z"])
    expect(result.queuedCount).toBe(1)
    expect(result.lastActivityAt).toBe("2026-07-03T00:00:00Z")
    // agentTitle from prior summary is kept when the rows carry none.
    expect(result.agentTitle).toBe("Ditto")
  })

  it("RECONCILES: keeps the newer updatedAt copy of a row in both prior+incoming", () => {
    const prior = applyQueueMessages(undefined, "main", [
      event({
        type: "message",
        id: "a",
        status: "running",
        updatedAt: "2026-07-03T00:00:02Z",
      }),
    ])
    // A stale snapshot still shows the SAME row as queued at an OLDER time.
    const result = applyQueueMessages(prior, "main", [
      event({
        type: "message",
        id: "a",
        status: "queued",
        updatedAt: "2026-07-03T00:00:01Z",
      }),
    ])
    expect(result.items).toHaveLength(1)
    expect(result.items[0].status).toBe("running")
    expect(result.runningCount).toBe(1)
    expect(result.queuedCount).toBe(0)
  })

  it("keeps a prior row the (stale) snapshot doesn't mention", () => {
    const prior = applyQueueMessages(undefined, "main", [
      event({ type: "message", id: "a", status: "queued" }),
    ])
    // Snapshot from before `a` was enqueued — must not drop the live row.
    const result = applyQueueMessages(prior, "main", [
      event({ type: "message", id: "b", status: "queued" }),
    ])
    expect(result.items.map((m) => m.id)).toEqual(["a", "b"])
    expect(result.queuedCount).toBe(2)
  })

  it("does NOT resurrect a row a terminal `message` frame already drained", () => {
    // Enqueue → running (socket-reduced), then the terminal frame drains it.
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", id: "a", status: "queued" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      event({ type: "message", id: "a", status: "completed" })
    )
    expect(state.items).toEqual([])
    // A LATE enqueue-time snapshot still listing `a` as queued arrives AFTER the
    // terminal transition — it must NOT bring the drained row back.
    const resurrected = applyQueueMessages(state, "main", [
      event({ type: "message", id: "a", status: "queued" }),
    ])
    expect(resurrected.items).toEqual([])
    expect(resurrected.queuedCount).toBe(0)
  })

  it("drops a terminal row from the view but tombstones its identity", () => {
    // A snapshot carrying a terminal row: excluded from the view AND tombstoned,
    // so a subsequent stale `queued` snapshot for it stays out too.
    const state = applyQueueMessages(undefined, "main", [
      event({ type: "message", id: "a", status: "completed" }),
      event({ type: "message", id: "b", status: "queued" }),
    ])
    expect(state.items.map((m) => m.id)).toEqual(["b"])
    expect(state.terminalIdentities).toContain("a")
    const later = applyQueueMessages(state, "main", [
      event({ type: "message", id: "a", status: "queued" }),
      event({ type: "message", id: "b", status: "queued" }),
    ])
    expect(later.items.map((m) => m.id)).toEqual(["b"])
  })
})

describe("applyQueueSummary", () => {
  it("sets authoritative counts while keeping existing message rows", () => {
    const withItems = applyQueueMessages(undefined, "main", [
      event({ type: "message", id: "a", status: "queued" }),
    ])
    const result = applyQueueSummary(withItems, {
      agentID: "main",
      agentTitle: "Ditto",
      queuedCount: 7,
      runningCount: 2,
      lastActivityAt: "2026-07-03T01:00:00Z",
    })
    expect(result.items.map((m) => m.id)).toEqual(["a"])
    expect(result.queuedCount).toBe(7)
    expect(result.runningCount).toBe(2)
    expect(result.agentTitle).toBe("Ditto")
    expect(result.lastActivityAt).toBe("2026-07-03T01:00:00Z")
  })
})

describe("chatHistoryToQueueState", () => {
  it("wraps a REST chat-messages response", () => {
    const state = chatHistoryToQueueState("main", {
      items: [event({ type: "message", id: "a", status: "queued" })],
    })
    expect(state.agentID).toBe("main")
    expect(state.queuedCount).toBe(1)
  })
})

describe("planQueueSnapshot", () => {
  it("returns null for non-snapshot frames", () => {
    expect(planQueueSnapshot(event({ type: "message" }))).toBeNull()
  })

  it("patches one agent from a messages snapshot (data.items)", () => {
    const patches = planQueueSnapshot(
      event({
        type: "queue.messages.snapshot",
        agentID: "main",
        data: {
          items: [
            { type: "message", id: "a", status: "queued" },
            { type: "message", id: "b", status: "running" },
          ],
        },
      })
    )
    expect(patches).toHaveLength(1)
    const state = patches![0].apply(undefined)
    expect(patches![0].agentID).toBe("main")
    expect(state.items.map((m) => m.id)).toEqual(["a", "b"])
    expect(state.queuedCount).toBe(1)
    expect(state.runningCount).toBe(1)
  })

  it("accepts a bare-array messages snapshot payload", () => {
    const patches = planQueueSnapshot(
      event({
        type: "queue.messages.snapshot",
        agentID: "main",
        data: [{ type: "message", id: "a", status: "queued" }],
      })
    )
    expect(patches![0].apply(undefined).items.map((m) => m.id)).toEqual(["a"])
  })

  it("falls back to the topic's threadID for a messages snapshot agent id", () => {
    const patches = planQueueSnapshot(
      event({
        type: "queue.messages.snapshot",
        topic: threadTopic(SELF, "agent-7"),
        data: { items: [] },
      })
    )
    expect(patches![0].agentID).toBe("agent-7")
  })

  it("returns null for a messages snapshot with no resolvable agent id", () => {
    expect(
      planQueueSnapshot(
        event({ type: "queue.messages.snapshot", data: { items: [] } })
      )
    ).toBeNull()
  })

  it("patches one agent per summary in a summary snapshot", () => {
    const patches = planQueueSnapshot(
      event({
        type: "queue.summary.snapshot",
        data: {
          items: [
            { agentID: "main", queuedCount: 2, runningCount: 1 },
            { agentID: "other", queuedCount: 0, runningCount: 0 },
          ],
        },
      })
    )
    expect(patches!.map((p) => p.agentID)).toEqual(["main", "other"])
    const mainState = patches![0].apply(undefined)
    expect(mainState.queuedCount).toBe(2)
    expect(mainState.runningCount).toBe(1)
  })

  it("drops summaries without an agent id and returns null when none remain", () => {
    expect(
      planQueueSnapshot(
        event({
          type: "queue.summary.snapshot",
          data: { items: [{ queuedCount: 3, runningCount: 0 }] },
        })
      )
    ).toBeNull()
  })
})

describe("applyQueueMessageEvent", () => {
  const queued = (id: string, extra: Record<string, unknown> = {}) =>
    event({ type: "message", id, status: "queued", ...extra })

  it("inserts a new queued row and derives counts", () => {
    const state = applyQueueMessageEvent(undefined, "main", queued("a"))
    expect(state.items.map((m) => m.id)).toEqual(["a"])
    expect(state.queuedCount).toBe(1)
    expect(state.runningCount).toBe(0)
  })

  it("appends additional rows in arrival order", () => {
    let state = applyQueueMessageEvent(undefined, "main", queued("a"))
    state = applyQueueMessageEvent(state, "main", queued("b"))
    expect(state.items.map((m) => m.id)).toEqual(["a", "b"])
    expect(state.queuedCount).toBe(2)
  })

  it("upserts in place (last status wins, keeping position)", () => {
    let state = applyQueueMessageEvent(undefined, "main", queued("a"))
    state = applyQueueMessageEvent(state, "main", queued("b"))
    state = applyQueueMessageEvent(
      state,
      "main",
      event({ type: "message", id: "a", status: "running" })
    )
    expect(state.items.map((m) => m.id)).toEqual(["a", "b"])
    expect(state.items[0].status).toBe("running")
    expect(state.queuedCount).toBe(1)
    expect(state.runningCount).toBe(1)
  })

  it("reconciles an optimistic clientMessageID row with the server row", () => {
    // Optimistic echo carries only clientMessageID; the server row later adds a
    // real id but keeps the same clientMessageID — must NOT duplicate.
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", clientMessageID: "cmid-1", status: "queued" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      event({
        type: "message",
        id: "srv-1",
        clientMessageID: "cmid-1",
        status: "running",
      })
    )
    expect(state.items).toHaveLength(1)
    expect(state.items[0].status).toBe("running")
    expect(state.runningCount).toBe(1)
  })

  it("REMOVES the row on a terminal status", () => {
    let state = applyQueueMessageEvent(undefined, "main", queued("a"))
    state = applyQueueMessageEvent(state, "main", queued("b"))
    for (const status of ["completed", "failed", "canceled"]) {
      const removed = applyQueueMessageEvent(
        state,
        "main",
        event({ type: "message", id: "a", status })
      )
      expect(removed.items.map((m) => m.id)).toEqual(["b"])
      expect(removed.queuedCount).toBe(1)
    }
  })

  it("is a no-op removal when the terminal row was never queued", () => {
    const state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", id: "gone", status: "completed" })
    )
    expect(state.items).toEqual([])
    expect(state.queuedCount).toBe(0)
  })

  it("keeps the agent title across upserts when a later frame omits it", () => {
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      queued("a", { agentTitle: "Ditto" })
    )
    state = applyQueueMessageEvent(state, "main", queued("b"))
    expect(state.agentTitle).toBe("Ditto")
  })
})

describe("dropQueueRowForFinishedStream", () => {
  it("removes + tombstones the row matching the finished turn's clientMessageID", () => {
    const state = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        id: "a",
        clientMessageID: "cmid-1",
        status: "running",
      })
    )
    const done = event({
      type: "stream.done",
      clientMessageID: "cmid-1",
      streamID: "stream-1",
    })
    const result = dropQueueRowForFinishedStream(state, done)
    expect(result.items).toEqual([])
    expect(result.runningCount).toBe(0)
    // Tombstoned: a late queued snapshot for the same row can't resurrect it.
    const resurrected = applyQueueMessages(result, "main", [
      event({
        type: "message",
        id: "a",
        clientMessageID: "cmid-1",
        status: "queued",
      }),
    ])
    expect(resurrected.items).toEqual([])
  })

  it("matches by streamID against the row id", () => {
    const state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", id: "stream-7", status: "running" })
    )
    const result = dropQueueRowForFinishedStream(
      state,
      event({ type: "stream.done", streamID: "stream-7" })
    )
    expect(result.items).toEqual([])
  })

  it("is a no-op when no row matches", () => {
    const state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", id: "a", status: "queued" })
    )
    const result = dropQueueRowForFinishedStream(
      state,
      event({ type: "stream.done", streamID: "other" })
    )
    expect(result).toBe(state)
  })
})

describe("planQueueMessage", () => {
  it("plans an upsert patch for a queued message frame", () => {
    const patches = planQueueMessage(
      event({
        type: "message",
        agentID: "main",
        id: "a",
        status: "queued",
      })
    )
    expect(patches).toHaveLength(1)
    expect(patches![0].agentID).toBe("main")
    expect(patches![0].apply(undefined).items.map((m) => m.id)).toEqual(["a"])
  })

  it("falls back to the topic threadID for the agent id", () => {
    const patches = planQueueMessage(
      event({
        type: "message",
        topic: threadTopic(SELF, "agent-9"),
        id: "a",
        status: "running",
      })
    )
    expect(patches![0].agentID).toBe("agent-9")
  })

  it("plans a removal patch for a terminal message frame", () => {
    const patches = planQueueMessage(
      event({ type: "message", agentID: "main", id: "a", status: "completed" })
    )
    const state = patches![0].apply(
      applyQueueMessageEvent(
        undefined,
        "main",
        event({ type: "message", id: "a", status: "queued" })
      )
    )
    expect(state.items).toEqual([])
  })

  it("ignores messages without a queue-lifecycle status", () => {
    expect(
      planQueueMessage(event({ type: "message", agentID: "main", id: "a" }))
    ).toBeNull()
    expect(
      planQueueMessage(
        event({
          type: "message",
          agentID: "main",
          id: "a",
          status: "streaming",
        })
      )
    ).toBeNull()
  })

  it("ignores non-message frames and rows with no resolvable agent id", () => {
    expect(
      planQueueMessage(event({ type: "stream.done", status: "queued" }))
    ).toBeNull()
    expect(
      planQueueMessage(event({ type: "message", id: "a", status: "queued" }))
    ).toBeNull()
  })
})
