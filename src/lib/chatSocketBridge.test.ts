import { describe, expect, it, vi } from "vitest"
import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  threadTopic,
  userTopic,
} from "@/api/chatSocket"
import {
  activeThreadChatTopic,
  type ChatBridgeScope,
  chatEventInvalidations,
  eventTargetsScope,
  isPairFinalizedEvent,
  kgOwnerUid,
  MAIN_SESSION_ID,
  promptStatusIsStreaming,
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
