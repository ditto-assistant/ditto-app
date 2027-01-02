import type { TranslateFn } from "@/i18n"
import es from "@/locales/es.json"
import { describe, expect, it, vi } from "vitest"
import {
  beginSharedAgentsLoading,
  setSharedAgentsRegistry,
} from "@/api/agentShares"
import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  threadTopic,
  userTopic,
} from "@/api/chatSocket"
import {
  activeThreadChatTopic,
  activeThreadChatTopicForGraph,
  applyQueueMessageEvent,
  applyQueueMessages,
  applyQueueSummary,
  type ChatBridgeScope,
  chatEventInvalidations,
  chatHistoryToQueueState,
  chatQueueKey,
  type ComposerScope,
  connectorEventInvalidations,
  connectorMessageEventUpdates,
  connectorTypingEventNotices,
  countQueuedMessages,
  countRunningMessages,
  createQueryInvalidationQueue,
  eventTargetsScope,
  finalizedEventScope,
  isPairFinalizedEvent,
  isStoppedStreamTerminal,
  kgOwnerUid,
  MAIN_SESSION_ID,
  planQueueMessage,
  planQueueSnapshot,
  planStreamEvent,
  promptStatusAttribution,
  promptStatusComposerIntent,
  promptStatusIsStreaming,
  promptStatusThreadWaiting,
  queueSnapshotCompletedPairs,
  SESSIONS_HEAD_REFRESH,
  STOPPED_REPLY_MESSAGE,
  streamErrorDisplayMessage,
  withStoppedNotice,
  workflowSuggestionFromChatEvent,
} from "./chatSocketBridge"

import { toUserFacingError } from "@/lib/errors/userFacingError"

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

  it("keeps a shared graph's implicit main thread in the viewer namespace", () => {
    expect(
      activeThreadChatTopic(`app_feedback-triager_${OWNER}`, SELF, null)
    ).toBe(mainThreadTopic)
  })

  it("namespaces the topic by the kg owner, not the viewer", () => {
    expect(activeThreadChatTopic(`user_memories_${OWNER}`, SELF, "t-1")).toBe(
      threadTopic(OWNER, "t-1")
    )
  })
})

describe("activeThreadChatTopicForGraph", () => {
  it("does not derive a topic while a non-main graph alias is unresolved", () => {
    expect(
      activeThreadChatTopicForGraph(
        { kgID: "", ready: false },
        SELF,
        "external:minos-public-knowledge-graph-1-0-0-791e2647"
      )
    ).toBeNull()
  })

  it("uses self for a ready main graph", () => {
    expect(
      activeThreadChatTopicForGraph({ kgID: "", ready: true }, SELF, null)
    ).toBe(mainThreadTopic)
  })

  it("defers personal non-main topic derivation while the shared-agent registry is loading, then resolves the shared owner", () => {
    setSharedAgentsRegistry([])
    const release = beginSharedAgentsLoading()
    try {
      expect(
        activeThreadChatTopicForGraph(
          { kgID: "", ready: true },
          SELF,
          "shared-thread-1"
        )
      ).toBeNull()

      setSharedAgentsRegistry([
        {
          id: "shared-agent-1",
          ownerUid: OWNER,
          ownerHandle: "owner",
          ownerName: "Owner",
          name: "Shared Ops",
          status: "active",
          mainThreadId: "shared-thread-1",
          shareId: "share-1",
          role: "editor",
          ownerAccountAnswers: false,
          metadata: {},
          lastActivityAt: null,
          sharedAt: "2026-10-01T00:00:00Z",
          createdAt: "2026-10-01T00:00:00Z",
          updatedAt: "2026-10-01T00:00:00Z",
        },
      ])
      release()

      expect(
        activeThreadChatTopicForGraph(
          { kgID: "", ready: true },
          SELF,
          "shared-thread-1"
        )
      ).toBe(threadTopic(OWNER, "shared-thread-1"))
    } finally {
      release()
      setSharedAgentsRegistry([])
    }
  })

  it("uses self for a ready shared graph with no concrete thread", () => {
    expect(
      activeThreadChatTopicForGraph(
        { kgID: `app_feedback-triager_${OWNER}`, ready: true },
        SELF,
        null
      )
    ).toBe(mainThreadTopic)
  })

  it("uses the graph owner for a ready shared graph", () => {
    expect(
      activeThreadChatTopicForGraph(
        { kgID: `user_memories_${OWNER}`, ready: true },
        SELF,
        "external:minos-public-knowledge-graph-1-0-0-791e2647"
      )
    ).toBe(
      threadTopic(OWNER, "external:minos-public-knowledge-graph-1-0-0-791e2647")
    )
  })

  it("uses the authoritative storage principal for a company thread", () => {
    expect(
      activeThreadChatTopicForGraph(
        {
          kgID: `app_ditto_${OWNER}`,
          threadOwnerUID: "graph_storage_company-ditto",
          ready: true,
        },
        SELF,
        "1784742179358"
      )
    ).toBe(threadTopic("graph_storage_company-ditto", "1784742179358"))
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

  it("ignores the same thread id in another graph (ditto-app#2243)", () => {
    const company = "app_42_" + OWNER
    for (const isStreaming of [true, false]) {
      // A company graph's Main Agent while the personal main graph is open.
      expect(
        promptStatusComposerIntent(
          event({
            type: "prompt.status",
            graphID: company,
            data: { isStreaming, authorUID: SELF, sessionID: MAIN_SESSION_ID },
          }),
          composerScope({ kgID: "" })
        )
      ).toBe(null)
      // The personal main graph's stream while the company graph is open.
      expect(
        promptStatusComposerIntent(
          promptStatus({
            isStreaming,
            authorUID: SELF,
            sessionID: MAIN_SESSION_ID,
          }),
          composerScope({ kgID: company })
        )
      ).toBe(null)
      // The same graph still drives the composer.
      expect(
        promptStatusComposerIntent(
          event({
            type: "prompt.status",
            graphID: company,
            data: { isStreaming, authorUID: SELF, sessionID: MAIN_SESSION_ID },
          }),
          composerScope({ kgID: company })
        )
      ).toBe(isStreaming)
    }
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
      "chat.content",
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

  it("scopes a BACKGROUND thread's finalized message to that thread's feed", () => {
    // A queued agent finishing in another thread rides the user topic with the
    // thread id (agentID) + its graph. The feed the user is reading must stay
    // untouched; only that thread's cache goes stale.
    const background = event({
      type: "message",
      topic: userTopic(SELF),
      status: "completed",
      agentID: "t-background",
      graphID: `app_acme_${OWNER}`,
    })
    expect(
      chatEventInvalidations(background, scope({ sessionId: "t-active" }))
    ).toEqual([
      ["conversations", SELF, `app_acme_${OWNER}`, "t-background"],
      ["sessions", `app_acme_${OWNER}`],
    ])
  })

  it("lets a background thread finalize while THIS thread has a pending message", () => {
    const background = event({
      type: "message",
      topic: userTopic(SELF),
      status: "completed",
      agentID: "t-background",
    })
    expect(
      chatEventInvalidations(
        background,
        scope({ sessionId: "t-active", hasActivePendingMessage: true })
      )
    ).toEqual([
      ["conversations", SELF, "", "t-background"],
      ["sessions", ""],
    ])
  })

  it("does not refetch the active feed for another thread's prompt.status", () => {
    const otherThreadDone = event({
      type: "prompt.status",
      topic: userTopic(SELF),
      data: { isStreaming: false, sessionID: "t-other", graphID: "" },
    })
    const keys = chatEventInvalidations(
      otherThreadDone,
      scope({ sessionId: "t-active" })
    )
    expect(keys).toEqual([
      ["conversations", SELF, "", "t-other"],
      ["sessions", ""],
    ])
  })

  it("assumes the ACTIVE graph for a graph-less frame naming the active thread", () => {
    const shared = scope({ kgID: `app_acme_${OWNER}`, sessionId: "t-9" })
    const finalized = event({
      type: "message",
      topic: userTopic(SELF),
      status: "completed",
      agentID: "t-9",
    })
    expect(finalizedEventScope(finalized, shared)).toEqual({
      graphID: `app_acme_${OWNER}`,
      sessionId: "t-9",
    })
  })

  it("refreshes only the connector graph after durable thread-name updates", () => {
    const graphID = `app_whatsapp_${SELF}`
    expect(
      chatEventInvalidations(
        event({
          type: "connector.threads.updated",
          topic: userTopic(SELF),
          graphID,
          data: { provider: "whatsapp", sessionIDs: ["external:whatsapp:1"] },
        }),
        scope()
      )
    ).toEqual([["sessions", graphID]])
  })

  it("also refreshes connector connections on Discord presence and thread updates", () => {
    expect(
      chatEventInvalidations(
        event({
          type: "connector.threads.updated",
          topic: userTopic(SELF),
          data: { provider: "discord", sessionIDs: [] },
        }),
        scope()
      )
    ).toEqual([["sessions", ""], ["connector-connections"]])
  })

  it("refreshes the main graph when a connector update omits graphID", () => {
    // Connector threads live in the owner's main graph, which the backend
    // encodes as "" (omitted on the wire). Viewing an app graph must not
    // redirect the refresh to that graph and leave the main list stale.
    expect(
      chatEventInvalidations(
        event({
          type: "connector.threads.updated",
          topic: userTopic(SELF),
        }),
        scope({ kgID: `app_whatsapp_${SELF}` })
      )
    ).toEqual([["sessions", ""]])
  })

  it("refreshes connector threads even while a local message is pending", () => {
    expect(
      chatEventInvalidations(
        event({
          type: "connector.threads.updated",
          topic: userTopic(SELF),
        }),
        scope({ hasActivePendingMessage: true })
      )
    ).toEqual([["sessions", ""]])
  })

  it("ignores connector thread updates for another user", () => {
    expect(
      chatEventInvalidations(
        event({
          type: "connector.threads.updated",
          topic: userTopic("someone-else"),
          graphID: `app_whatsapp_${SELF}`,
        }),
        scope()
      )
    ).toEqual([])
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
    // A genuinely live turn suppresses only the active feed repair to avoid
    // rendering the durable pair beside its synthetic slot. The independent
    // sessions list can still repair. Completed recovery slots expose
    // hasActivePendingMessage=false and therefore take the full path above.
    expect(
      chatEventInvalidations(
        event({ type: "sync.required", topic: userTopic(SELF) }),
        scope({ hasActivePendingMessage: true })
      )
    ).toEqual([["sessions", ""]])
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
        event({ type: "chat.content", topic: mainThreadTopic }),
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

describe("connectorEventInvalidations", () => {
  const readStatesKey = ["connector-thread-read-states", SELF]
  // The parsed shape, which is what the bridge hands to the cache: a pushed
  // row carries its reply/edit/reaction state too, so a reaction added on
  // another device lands live instead of waiting for the next sync.
  const pushedMessage = {
    id: "row-1",
    messageId: "provider-1",
    clientActionId: "action-1",
    senderId: "sender-1",
    senderName: "Alice",
    senderAvatarUrl: "",
    text: "hello over websocket",
    sentAt: "2026-09-02T12:00:00Z",
    editedAt: "",
    replyToMessageId: "",
    isFromSelf: false,
    attachments: [],
    reactions: [],
  }

  it("reads canonical message bodies without scheduling a REST refresh", () => {
    const pushed = event({
      type: "connector.messages.updated",
      topic: userTopic(SELF),
      data: {
        sessionIDs: ["external:telegram:a"],
        messages: [
          { sessionID: "external:telegram:a", message: pushedMessage },
        ],
      },
    })

    expect(connectorMessageEventUpdates(pushed, SELF)).toEqual([
      { sessionID: "external:telegram:a", message: pushedMessage },
    ])
    expect(connectorEventInvalidations(pushed, SELF)).toEqual([readStatesKey])
  })

  it("falls back to the named REST page for incomplete payloads", () => {
    const malformed = event({
      type: "connector.messages.updated",
      topic: userTopic(SELF),
      data: {
        sessionIDs: ["external:telegram:a"],
        messages: [
          { sessionID: "external:telegram:a", message: pushedMessage },
          { sessionID: "external:telegram:a", message: { id: "broken" } },
        ],
      },
    })

    expect(connectorMessageEventUpdates(malformed, SELF)).toHaveLength(1)
    expect(connectorEventInvalidations(malformed, SELF)).toEqual([
      ["connector-messages", SELF, "external:telegram:a"],
      readStatesKey,
    ])
  })

  it("honors an explicit oversized-payload recovery hint", () => {
    expect(
      connectorEventInvalidations(
        event({
          type: "connector.messages.updated",
          topic: userTopic(SELF),
          data: {
            sessionIDs: ["external:telegram:a"],
            messages: [
              { sessionID: "external:telegram:a", message: pushedMessage },
            ],
            requiresRefresh: true,
          },
        }),
        SELF
      )
    ).toEqual([
      ["connector-messages", SELF, "external:telegram:a"],
      readStatesKey,
    ])
  })

  it("targets only connector sessions named by an update", () => {
    expect(
      connectorEventInvalidations(
        event({
          type: "connector.messages.updated",
          topic: userTopic(SELF),
          data: {
            sessionIDs: ["external:telegram:a", "external:telegram:b"],
          },
        }),
        SELF
      )
    ).toEqual([
      ["connector-messages", SELF, "external:telegram:a"],
      ["connector-messages", SELF, "external:telegram:b"],
      readStatesKey,
    ])
  })

  it("refreshes only sessions after connector thread shells are durable", () => {
    expect(
      connectorEventInvalidations(
        event({
          type: "connector.threads.updated",
          topic: userTopic(SELF),
          data: { sessionIDs: ["external:telegram:new-thread"] },
        }),
        SELF
      )
    ).toEqual([SESSIONS_HEAD_REFRESH, readStatesKey])
  })

  it("broad-invalidates connector history after a replay gap", () => {
    expect(
      connectorEventInvalidations(
        event({ type: "sync.required", topic: userTopic(SELF) }),
        SELF
      )
    ).toEqual([
      ["connector-messages", SELF],
      ["sessions"],
      ["connector-attention", SELF],
      readStatesKey,
    ])
    expect(
      connectorEventInvalidations(event({ type: "sync.required" }), SELF)
    ).toEqual([
      ["connector-messages", SELF],
      ["sessions"],
      ["connector-attention", SELF],
      readStatesKey,
    ])
  })

  it("rehydrates connector history after the own-user subscription is ready", () => {
    expect(
      connectorEventInvalidations(
        event({ type: "subscribed", topic: userTopic(SELF) }),
        SELF
      )
    ).toEqual([
      ["connector-messages", SELF],
      SESSIONS_HEAD_REFRESH,
      ["connector-attention", SELF],
      readStatesKey,
    ])
    expect(
      connectorEventInvalidations(
        event({ type: "subscribed", topic: userTopic("other") }),
        SELF
      )
    ).toEqual([])
  })

  it("ignores connector events for another user", () => {
    expect(
      connectorEventInvalidations(
        event({
          type: "connector.messages.updated",
          topic: userTopic("other"),
          data: { sessionIDs: ["external:telegram:a"] },
        }),
        SELF
      )
    ).toEqual([])
  })
})

describe("createQueryInvalidationQueue", () => {
  it("deduplicates bursts and runs one trailing wave after an active refetch", async () => {
    const resolvers: Array<() => void> = []
    const invalidate = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const queue = createQueryInvalidationQueue(invalidate)
    const keyA = ["connector-messages", SELF, "session-a"] as const
    const keyB = ["connector-messages", SELF, "session-b"] as const

    queue.enqueue([keyA, keyA, keyB])
    await Promise.resolve()
    expect(invalidate.mock.calls).toEqual([[keyA], [keyB]])

    queue.enqueue([keyA, keyA])
    expect(invalidate).toHaveBeenCalledTimes(2)

    resolvers.splice(0).forEach((resolve) => resolve())
    await Promise.resolve()
    await Promise.resolve()
    expect(invalidate).toHaveBeenCalledTimes(3)
    expect(invalidate).toHaveBeenLastCalledWith(keyA)

    resolvers.splice(0).forEach((resolve) => resolve())
    queue.dispose()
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
    ).toEqual({ sessionId: "t-1", graphID: "", waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: { isStreaming: false, sessionID: "t-1" },
        })
      )
    ).toEqual({ sessionId: "t-1", graphID: "", waiting: false })
  })

  it("does NOT filter by author (background threads still light up)", () => {
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: { isStreaming: true, authorUID: OWNER, sessionID: "t-9" },
        })
      )
    ).toEqual({ sessionId: "t-9", graphID: "", waiting: true })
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
    ).toEqual({ sessionId: "t-topic", graphID: "", waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({ type: "prompt.status", data: { isStreaming: true } })
      )
    ).toEqual({ sessionId: MAIN_SESSION_ID, graphID: "", waiting: true })
  })

  it("maps stream terminal frames to their thread's waiting state", () => {
    expect(
      promptStatusThreadWaiting(
        event({
          type: "stream.start",
          topic: threadTopic(OWNER, "t-stream"),
        })
      )
    ).toEqual({ sessionId: "t-stream", graphID: "", waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "stream.done",
          topic: threadTopic(OWNER, "t-stream"),
        })
      )
    ).toEqual({ sessionId: "t-stream", graphID: "", waiting: false })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "stream.error",
          topic: threadTopic(OWNER, "t-stream"),
        })
      )
    ).toEqual({ sessionId: "t-stream", graphID: "", waiting: false })
  })

  it("carries the frame's graph so one Ditto's stream stays in that Ditto", () => {
    // ditto-app#2243: "main" exists in every graph; without the graph a
    // company graph's stream lit up the personal Main Agent.
    const company = "app_42_" + OWNER
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          graphID: company,
          data: { isStreaming: true, sessionID: MAIN_SESSION_ID },
        })
      )
    ).toEqual({ sessionId: MAIN_SESSION_ID, graphID: company, waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: {
            isStreaming: false,
            sessionID: MAIN_SESSION_ID,
            graphID: company,
          },
        })
      )
    ).toEqual({ sessionId: MAIN_SESSION_ID, graphID: company, waiting: false })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "stream.done",
          graphID: company,
          topic: threadTopic(OWNER, "t-stream"),
        })
      )
    ).toEqual({ sessionId: "t-stream", graphID: company, waiting: false })
  })

  it("reads a graph-less frame as the main graph's, never the open one", () => {
    // The backend omits graphID only for the main graph, so a graph-less
    // "main" frame must not land on another Ditto's "main" thread.
    expect(
      promptStatusThreadWaiting(
        event({
          type: "prompt.status",
          data: { isStreaming: true, sessionID: MAIN_SESSION_ID },
        })
      )
    ).toEqual({ sessionId: MAIN_SESSION_ID, graphID: "", waiting: true })
    expect(
      promptStatusThreadWaiting(
        event({
          type: "stream.done",
          topic: threadTopic(OWNER, "t-stream"),
          data: { graphID: "app_7_" + OWNER },
        })
      )
    ).toEqual({
      sessionId: "t-stream",
      graphID: "app_7_" + OWNER,
      waiting: false,
    })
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

describe("workflowSuggestionFromChatEvent", () => {
  const suggestion = {
    version: 1,
    status: "open",
    stepCount: 14,
    toolCount: 6,
    integrations: ["github"],
    title: "Weekly PR digest",
    signature: "github__list_pull_requests",
  }
  const frame = (extra: Record<string, unknown> = {}) =>
    event({
      type: "workflow.suggestion",
      topic: mainThreadTopic,
      data: { pairId: "pair-1", suggestion },
      ...extra,
    })

  it("reads the pair id and suggestion from the frame's data", () => {
    expect(workflowSuggestionFromChatEvent(frame(), SELF)).toEqual({
      pairId: "pair-1",
      suggestion,
    })
  })

  it("keeps a frame that names this viewer as the author", () => {
    expect(
      workflowSuggestionFromChatEvent(frame({ authorUID: SELF }), SELF)
    ).not.toBeNull()
  })

  it("drops a frame for another member's turn on a shared thread", () => {
    expect(
      workflowSuggestionFromChatEvent(frame({ authorUID: OWNER }), SELF)
    ).toBeNull()
  })

  it("drops other frame types and malformed payloads", () => {
    expect(
      workflowSuggestionFromChatEvent(frame({ type: "chat.usage" }), SELF)
    ).toBeNull()
    expect(
      workflowSuggestionFromChatEvent(
        frame({ data: { pairId: "pair-1", suggestion: { status: "open" } } }),
        SELF
      )
    ).toBeNull()
  })

  // The judge decides after the turn: the frame comes on the author's user
  // stream with no streamID or seq, keyed by the pair, maybe for a thread the
  // viewer isn't looking at, and seconds after the turn's stream.done.
  it("reads the after-turn frame from the author's user stream", () => {
    const late = event({
      type: "workflow.suggestion",
      topic: `userstream:${SELF}`,
      id: "pair-1",
      threadID: "some-other-thread",
      graphID: "",
      authorUID: SELF,
      data: { pairId: "pair-1", suggestion },
    })
    expect(late.streamID).toBe("")
    expect(late.seq).toBe(0)
    expect(workflowSuggestionFromChatEvent(late, SELF)).toEqual({
      pairId: "pair-1",
      suggestion,
    })
  })

  it("is not a stream frame, so it is never suppressed as a local echo", () => {
    expect(
      planStreamEvent(frame(), {
        isLocalEcho: () => true,
        activeSessionId: MAIN_SESSION_ID,
      })
    ).toEqual({ kind: "none" })
  })
})

describe("planStreamEvent", () => {
  // `idle`: no local pair, and the user is viewing a DIFFERENT (inactive)
  // thread than the frame's `main` session. Background frames still update
  // their per-session slot so switching threads mid-stream has no gap.
  const idle = {
    isLocalEcho: () => false,
    activeSessionId: "inactive-session",
  }
  const streaming = {
    isLocalEcho: () => true,
    activeSessionId: MAIN_SESSION_ID,
  }
  // The user is viewing the `main` thread (the frame's session).
  const viewingMain = {
    isLocalEcho: () => false,
    activeSessionId: MAIN_SESSION_ID,
  }
  const mainStream = (type: string, extra: Record<string, unknown> = {}) =>
    event({ type, topic: threadTopic(SELF, MAIN_SESSION_ID), ...extra })

  it("returns none for non-stream frames and non-thread topics", () => {
    expect(planStreamEvent(event({ type: "message" }), idle)).toEqual({
      kind: "none",
    })
    expect(
      planStreamEvent(
        event({ type: "stream.done", topic: userTopic(SELF) }),
        idle
      )
    ).toEqual({ kind: "none" })
  })

  it("uses explicit threadID when stream frames arrive on the user topic", () => {
    expect(
      planStreamEvent(
        event({
          type: "stream.start",
          topic: userTopic(SELF),
          threadID: MAIN_SESSION_ID,
        }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "start",
      content: "",
    })
  })

  it("carries a stream.start input list (text plus attachments) and drops malformed parts", () => {
    const sourceContext = JSON.stringify({ v: 1, kind: "tool_round" })
    expect(
      planStreamEvent(
        mainStream("stream.start", {
          content: "what is in this?",
          data: {
            sourceContext,
            input: [
              { type: "text", content: "what is in this?" },
              {
                type: "image",
                content: "https://signed/x.png",
                storageKey: "uid/attachments/inference/ep/x.png",
                originalFilename: "image-1.png",
              },
              { type: "image", content: "" },
              { type: 42, content: "nope" },
              "junk",
            ],
          },
        }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "start",
      content: "what is in this?",
      identity: { streamID: undefined, turnID: undefined, sourceContext },
      input: [
        { type: "text", content: "what is in this?" },
        {
          type: "image",
          content: "https://signed/x.png",
          originalFilename: "image-1.png",
        },
      ],
    })
    expect(
      planStreamEvent(
        mainStream("stream.start", { content: "plain", data: { input: [] } }),
        viewingMain
      )
    ).not.toHaveProperty("input")
  })

  it("reads stream.start prompt text and chat.content deltas from data payloads", () => {
    expect(
      planStreamEvent(
        mainStream("stream.start", { data: { content: "Queued question" } }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "start",
      content: "Queued question",
    })
    expect(
      planStreamEvent(
        mainStream("chat.content", { data: { data: "token" } }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "token",
    })
    expect(
      planStreamEvent(mainStream("chat.content", { data: "raw token" }), {
        isLocalEcho: () => false,
        activeSessionId: MAIN_SESSION_ID,
      })
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "raw token",
    })
  })

  it("suppresses a frame that IS this device's own local turn echo (dedupe)", () => {
    for (const type of [
      "stream.start",
      "chat.content",
      "stream.done",
      "stream.error",
    ]) {
      expect(planStreamEvent(mainStream(type), streaming)).toEqual({
        kind: "suppress",
      })
    }
  })

  it("suppresses ONLY the matching turn: a concurrent turn on the same active session still renders", () => {
    // Local optimistic turn A holds the session's slot; the user is viewing it.
    // isLocalEcho matches ONLY clientMessageID "cmid-A" (turn A's own echo).
    const concurrent = {
      isLocalEcho: (_sessionId: string, clientMessageID: string) =>
        clientMessageID === "cmid-A",
      activeSessionId: MAIN_SESSION_ID,
    }
    // Turn A's own frames (matching clientMessageID) are suppressed…
    expect(
      planStreamEvent(
        mainStream("stream.start", { clientMessageID: "cmid-A", content: "" }),
        concurrent
      )
    ).toEqual({ kind: "suppress" })
    expect(
      planStreamEvent(
        mainStream("chat.content", {
          clientMessageID: "cmid-A",
          content: "a",
        }),
        concurrent
      )
    ).toEqual({ kind: "suppress" })
    // …but turn B's frames (different clientMessageID, same active session) are
    // NOT suppressed — they render live instead of stalling on an empty skeleton
    // (the rapid dual-send drop this fix targets).
    expect(
      planStreamEvent(
        mainStream("stream.start", { clientMessageID: "cmid-B", content: "" }),
        concurrent
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "start",
      content: "",
    })
    expect(
      planStreamEvent(
        mainStream("chat.content", {
          clientMessageID: "cmid-B",
          content: "tok",
        }),
        concurrent
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "tok",
    })
    // Turn B's terminal frame rehydrates its own session (not suppressed).
    expect(
      planStreamEvent(
        mainStream("stream.done", { clientMessageID: "cmid-B" }),
        concurrent
      )
    ).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
    })
  })

  it("passes the frame's clientMessageID through to isLocalEcho", () => {
    const seen: Array<[string, string]> = []
    planStreamEvent(
      mainStream("chat.content", { clientMessageID: "cmid-Z", content: "x" }),
      {
        isLocalEcho: (sessionId, clientMessageID) => {
          seen.push([sessionId, clientMessageID])
          return false
        },
        activeSessionId: MAIN_SESSION_ID,
      }
    )
    expect(seen).toEqual([[MAIN_SESSION_ID, "cmid-Z"]])
  })

  it("rehydrates a REMOTE stream's session on its terminal frame", () => {
    expect(planStreamEvent(mainStream("stream.done"), idle)).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
    })
    expect(
      planStreamEvent(
        event({
          type: "stream.error",
          topic: threadTopic(OWNER, "t-1"),
          error:
            'stream error: POST "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions": 400 Bad Request',
        }),
        idle
      )
    ).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: "t-1",
      errorMessage:
        "**Ditto couldn’t get a reply from Gemini.** Your message was sent and is still in this chat. Try another model, or review your Google AI connection in Settings → Usage.",
    })
  })

  it("explains Google AI quota failures instead of blaming the saved key", () => {
    expect(
      planStreamEvent(
        event({
          type: "stream.error",
          topic: threadTopic(OWNER, "t-1"),
          error:
            'stream error: POST "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions": 429 Too Many Requests',
        }),
        idle
      )
    ).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: "t-1",
      errorMessage:
        "**Gemini couldn’t reply because this Google AI project has reached a request or usage limit.** Your message was sent and is still in this chat. Wait for the quota to reset, choose another provider, or review the Google AI Studio key and billing in Settings → Usage.",
    })
  })

  it("explains non-Google provider rate limits", () => {
    expect(
      planStreamEvent(
        event({
          type: "stream.error",
          topic: threadTopic(OWNER, "t-1"),
          error: "provider failed: 429 rate limit exceeded",
        }),
        idle
      )
    ).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: "t-1",
      errorMessage:
        "**The selected AI provider is limiting requests right now.** Your message was sent and is still in this chat. Try again later, choose another provider, or review its usage in Settings → Usage.",
    })
  })

  it("still rehydrates a terminal frame even for the ACTIVE thread (no live stream kind)", () => {
    expect(planStreamEvent(mainStream("stream.done"), viewingMain)).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
    })
    expect(
      planStreamEvent(
        mainStream("stream.error", {
          error: "provider request failed",
        }),
        viewingMain
      )
    ).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      errorMessage:
        "**Ditto couldn’t get a reply.** Your message was sent and is still in this chat. Try again, choose another model, or review the provider connection in Settings → Usage.",
    })
  })

  describe("stopped vs failed terminals (#2845)", () => {
    const NO_PAIR_ERROR =
      "response ended before a durable assistant message was created"
    const stoppedTurns = new Set(["turn-stopped"])
    const viewingMainWithStops = {
      ...viewingMain,
      wasStopRequested: (turnID: string | undefined) =>
        !!turnID && stoppedTurns.has(turnID),
    }

    it("shows a stopped notice when a queued turn is canceled before its first token", () => {
      // The per-turn SSE fallback reports a canceled row by status, which
      // also covers a stop issued from another device.
      expect(
        planStreamEvent(
          mainStream("stream.error", {
            turnID: "turn-other-device",
            status: "canceled",
            error: "turn ended before streaming started",
          }),
          viewingMain
        )
      ).toMatchObject({
        kind: "rehydrate",
        errorMessage: STOPPED_REPLY_MESSAGE,
        identity: { turnID: "turn-other-device" },
      })
    })

    it("shows a stopped notice when this device stopped a turn after partial output", () => {
      // A stopped running turn ends in the same generic worker error as a
      // failure; only the local stop request distinguishes it.
      expect(
        planStreamEvent(
          mainStream("stream.error", {
            turnID: "turn-stopped",
            streamID: "stream-1",
            seq: 9,
            error: NO_PAIR_ERROR,
          }),
          viewingMainWithStops
        )
      ).toMatchObject({
        kind: "rehydrate",
        errorMessage: STOPPED_REPLY_MESSAGE,
      })
    })

    it("marks a stopped turn whose partial answer the backend saved (stream.done)", () => {
      // A backend that persists the partial answer ends the stopped turn with
      // stream.done + pairID rather than an error.
      expect(
        planStreamEvent(
          mainStream("stream.done", {
            turnID: "turn-stopped",
            data: { pairID: "pair-partial" },
          }),
          viewingMainWithStops
        )
      ).toMatchObject({
        kind: "rehydrate",
        pairId: "pair-partial",
        errorMessage: STOPPED_REPLY_MESSAGE,
      })
      expect(
        planStreamEvent(
          mainStream("stream.done", {
            turnID: "turn-finished",
            data: { pairID: "pair-full" },
          }),
          viewingMainWithStops
        )
      ).not.toHaveProperty("errorMessage")
    })

    it("keeps provider-failure guidance for a genuine upstream failure", () => {
      for (const [turnID, error] of [
        ["turn-failed", NO_PAIR_ERROR],
        ["turn-failed", "provider failed: 429 rate limit exceeded"],
      ]) {
        const plan = planStreamEvent(
          mainStream("stream.error", { turnID, error }),
          viewingMainWithStops
        )
        expect(plan).toMatchObject({ kind: "rehydrate" })
        expect(plan).not.toMatchObject({ errorMessage: STOPPED_REPLY_MESSAGE })
      }
      expect(
        planStreamEvent(
          mainStream("stream.error", {
            turnID: "turn-failed",
            error: NO_PAIR_ERROR,
          }),
          viewingMainWithStops
        )
      ).toMatchObject({
        errorMessage:
          "**Ditto couldn’t get a reply.** Your message was sent and is still in this chat. Try again, choose another model, or review the provider connection in Settings → Usage.",
      })
    })
  })

  it("retains server origin when other stream identity fields are absent", () => {
    expect(
      planStreamEvent(
        mainStream("stream.start", {
          messageOrigin: "mcp",
          streamID: "",
          messageID: "",
          turnID: "",
        }),
        viewingMain
      )
    ).toMatchObject({
      kind: "stream",
      phase: "start",
      identity: { messageOrigin: "mcp" },
    })
  })

  it("carries only the server-owned origin on stream start", () => {
    const plan = planStreamEvent(
      mainStream("stream.start", {
        messageOrigin: "mcp",
        streamID: "mcp-stream",
        messageID: "mcp-turn",
      }),
      viewingMain
    )
    expect(plan).toMatchObject({
      kind: "stream",
      phase: "start",
      identity: { messageOrigin: "mcp" },
    })
    const forged = planStreamEvent(
      mainStream("stream.start", {
        metadata: { messageOrigin: "mcp", sentFrom: { surface: "mcp" } },
      }),
      viewingMain
    )
    expect(forged).not.toMatchObject({ identity: { messageOrigin: "mcp" } })
  })

  it("preserves workflow completion origin only from the server event", () => {
    const event = planStreamEvent(
      mainStream("stream.start", { messageOrigin: "workflow_authoring" }),
      viewingMain
    )
    expect(event).toMatchObject({
      kind: "stream",
      phase: "start",
      identity: { messageOrigin: "workflow_authoring" },
    })
    const forged = planStreamEvent(
      mainStream("stream.start", {
        metadata: { messageOrigin: "workflow_authoring" },
      }),
      viewingMain
    )
    expect(forged).not.toMatchObject({
      identity: { messageOrigin: "workflow_authoring" },
    })
  })

  it("renders in-flight REMOTE frames LIVE for the ACTIVE thread (stream kind)", () => {
    expect(planStreamEvent(mainStream("stream.start"), viewingMain)).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "start",
      content: "",
    })
    expect(
      planStreamEvent(
        mainStream("chat.content", { content: "tok" }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "tok",
    })
  })

  it("renders reasoning deltas for a remote active-thread stream", () => {
    expect(
      planStreamEvent(
        mainStream("reasoning.content", { data: "thinking token" }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "reasoning-content",
      content: "thinking token",
    })
    expect(
      planStreamEvent(mainStream("reasoning.complete"), viewingMain)
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "reasoning-complete",
      content: "",
    })
  })

  it("renders seed memories before model output for a remote active-thread stream", () => {
    const data = {
      memories: [{ pairID: "memory-1", preview: "Relevant memory" }],
      retrieval: { predictedIntent: "recall" },
    }
    expect(
      planStreamEvent(mainStream("seed.memories", { data }), viewingMain)
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "seed-memories",
      data,
    })
  })

  it("routes tool and image frames through the remote stream plan", () => {
    const cases = [
      ["tool.call.progress", "tool-call-progress"],
      ["tool.call.completed", "tool-call-completed"],
      ["tool.result", "tool-result"],
      ["image.partial", "image-partial"],
      ["image.completed", "image-completed"],
      ["artifact.present", "artifact-present"],
      ["prompt.moderation", "prompt-moderation"],
      ["model.routing", "model-routing"],
    ] as const
    for (const [type, phase] of cases) {
      const data = { id: "tool-1" }
      expect(planStreamEvent(mainStream(type, { data }), idle)).toEqual({
        kind: "stream",
        graphId: "",
        sessionId: MAIN_SESSION_ID,
        phase,
        data,
      })
    }
  })

  it("delivers validated token usage to a remote active-thread stream", () => {
    const usage = {
      pairID: "pair-1",
      model: "openai/gpt-4.1-nano",
      agentTurns: 1,
      inputTokens: 17,
      outputTokens: 4,
      costCredits: 23,
      billed: true,
      costAvailable: true,
    }
    expect(
      planStreamEvent(mainStream("chat.usage", { data: usage }), viewingMain)
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "usage",
      usage,
    })
  })

  it("ignores malformed token usage instead of fabricating a cost", () => {
    expect(
      planStreamEvent(
        mainStream("chat.usage", {
          data: { inputTokens: 17, outputTokens: 4, costCredits: 0 },
        }),
        viewingMain
      )
    ).toEqual({ kind: "ignore" })
  })

  it("does NOT suppress content frames once a REMOTE slot exists (P1 self-suppression regression)", () => {
    // startRemoteStream sets a `remote-*` pendingMessageId; isLocalEcho excludes
    // remote slots (returns false) so chat.content keeps flowing instead of
    // being dropped.
    const remoteSlotActive = {
      isLocalEcho: () => false,
      activeSessionId: MAIN_SESSION_ID,
    }
    expect(
      planStreamEvent(
        mainStream("chat.content", { content: "tok2" }),
        remoteSlotActive
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "tok2",
    })
  })

  it("carries the resolved session id for a live stream on a shared-graph thread", () => {
    expect(
      planStreamEvent(
        event({
          type: "chat.content",
          topic: threadTopic(OWNER, "t-7"),
          graphID: "app_7_owner",
          content: "hi",
        }),
        { isLocalEcho: () => false, activeSessionId: "t-7" }
      )
    ).toEqual({
      kind: "stream",
      graphId: "app_7_owner",
      sessionId: "t-7",
      phase: "content",
      content: "hi",
    })
  })

  it("retains in-flight frames of a REMOTE stream on an INACTIVE thread", () => {
    expect(planStreamEvent(mainStream("stream.start"), idle)).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "start",
      content: "",
    })
    expect(planStreamEvent(mainStream("chat.content"), idle)).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "",
    })
  })

  it("passes the resolved graph, session, and clientMessageID to isLocalEcho", () => {
    const seen: Array<[string, string, string]> = []
    planStreamEvent(
      event({
        type: "stream.done",
        topic: threadTopic(OWNER, "t-5"),
        graphID: "app_5_owner",
        clientMessageID: "cmid-5",
      }),
      {
        isLocalEcho: (sessionId, clientMessageID, graphID) => {
          seen.push([graphID, sessionId, clientMessageID])
          return false
        },
        activeSessionId: "t-5",
      }
    )
    expect(seen).toEqual([["app_5_owner", "t-5", "cmid-5"]])
  })

  it("preserves per-turn identity on every remote stream plan", () => {
    expect(
      planStreamEvent(
        mainStream("chat.content", {
          streamID: "stream-2",
          turnID: "turn-2",
          messageID: "turn-2",
          content: "second",
        }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "second",
      identity: { streamID: "stream-2", turnID: "turn-2" },
    })
  })

  it("preserves server respondingAgent and mentionChain on remote stream frames", () => {
    const respondingAgent = { id: "main", name: "Main Agent" }
    const mentionChain = {
      triggeredByAgentID: "search-1",
      triggeredByAgentName: "Search",
      hop: 1,
      maxHops: 3,
    }
    expect(
      planStreamEvent(
        mainStream("chat.content", {
          streamID: "stream-m",
          turnID: "turn-m",
          messageID: "turn-m",
          content: "Working on it",
          respondingAgent,
          mentionChain,
        }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "content",
      content: "Working on it",
      identity: {
        streamID: "stream-m",
        turnID: "turn-m",
        respondingAgent,
        mentionChain,
      },
    })
  })

  it("records pair.created and carries the pair through terminal finalization", () => {
    expect(
      planStreamEvent(
        mainStream("pair.created", {
          id: "pair-2",
          streamID: "stream-2",
          turnID: "turn-2",
        }),
        viewingMain
      )
    ).toEqual({
      kind: "stream",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      phase: "pair-created",
      pairId: "pair-2",
      identity: { streamID: "stream-2", turnID: "turn-2" },
    })

    expect(
      planStreamEvent(
        mainStream("stream.done", {
          streamID: "stream-2",
          turnID: "turn-2",
          data: { pairID: "pair-2" },
        }),
        viewingMain
      )
    ).toEqual({
      kind: "rehydrate",
      graphId: "",
      sessionId: MAIN_SESSION_ID,
      pairId: "pair-2",
      identity: { streamID: "stream-2", turnID: "turn-2" },
    })
  })
})

describe("chatQueueKey", () => {
  it("keys per account, graph and agent", () => {
    expect(chatQueueKey("user-a", "app_company_owner", "main")).toEqual([
      "chatQueue",
      "user-a",
      "app_company_owner",
      "main",
    ])
  })

  it("keeps A to B to A queue caches isolated", () => {
    const personal = chatQueueKey("user-a", "", "main")
    const company = chatQueueKey("user-a", "app_company_owner", "main")
    expect(company).not.toEqual(personal)
    expect(chatQueueKey("user-a", "", "main")).toEqual(personal)
  })

  it("never shares Personal Main between accounts", () => {
    expect(chatQueueKey("user-a", "", "main")).not.toEqual(
      chatQueueKey("user-b", "", "main")
    )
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

  it("replaces items (snapshot is authoritative) and preserves lastActivityAt", () => {
    const prior = applyQueueSummary(undefined, {
      graphID: "",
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
})

describe("applyQueueSummary", () => {
  it("sets authoritative counts while keeping existing message rows", () => {
    const withItems = applyQueueMessages(undefined, "main", [
      event({ type: "message", id: "a", status: "queued" }),
    ])
    const result = applyQueueSummary(withItems, {
      graphID: "",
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

  it("takes a message out of the queue while it is part of the running reply", () => {
    let state = applyQueueMessageEvent(undefined, "main", queued("a"))
    const joined = queued("a", { metadata: { joinedTurnID: "turn-1" } })
    state = applyQueueMessageEvent(state, "main", joined)
    expect(state.items).toEqual([])
    expect(state.queuedCount).toBe(0)
    expect(applyQueueMessages(undefined, "main", [joined]).items).toEqual([])
    // One that failed keeps its row, for Retry.
    const failed = { ...joined, status: "failed" }
    expect(applyQueueMessages(undefined, "main", [failed]).items).toHaveLength(
      1
    )

    // The reply ended without it: the backend clears the mark and runs it.
    state = applyQueueMessageEvent(
      state,
      "main",
      event({ type: "message", id: "a", status: "running", metadata: {} })
    )
    expect(state.items.map((m) => m.status)).toEqual(["running"])
  })

  it("names the turn that answered a joined message in a snapshot", () => {
    const row = (id: string, metadata: Record<string, unknown>) => ({
      type: "message",
      id,
      status: "completed",
      metadata: { resultPairID: "pair-1", ...metadata },
    })
    const links = queueSnapshotCompletedPairs(
      event({
        type: "queue.messages.snapshot",
        agentID: "main",
        data: [row("own", {}), row("joined", { joinedTurnID: "own" })],
      })
    )
    expect(links.map((link) => [link.turnID, link.joinedTurnID])).toEqual([
      ["own", undefined],
      ["joined", "own"],
    ])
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

  it("removes completed and canceled rows", () => {
    let state = applyQueueMessageEvent(undefined, "main", queued("a"))
    state = applyQueueMessageEvent(state, "main", queued("b"))
    for (const status of ["completed", "canceled"]) {
      const removed = applyQueueMessageEvent(
        state,
        "main",
        event({ type: "message", id: "a", status })
      )
      expect(removed.items.map((m) => m.id)).toEqual(["b"])
      expect(removed.queuedCount).toBe(1)
    }
  })

  it("retains a failed row with its saved prompt and retry contract", () => {
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      queued("a", { content: "do not lose this" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      event({
        type: "message",
        id: "a",
        status: "failed",
        content: "do not lose this",
        code: "provider_insufficient_credits",
        error: "Your message is saved and can be retried.",
        retryable: true,
      })
    )

    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toEqual(
      expect.objectContaining({
        id: "a",
        status: "failed",
        content: "do not lose this",
        code: "provider_insufficient_credits",
        retryable: true,
      })
    )
    expect(state.queuedCount).toBe(0)
    expect(state.runningCount).toBe(0)
  })

  it("waits for the sanitized durable message after stream.error", () => {
    const state = applyQueueMessageEvent(
      undefined,
      "main",
      queued("a", { content: "saved prompt" })
    )
    const unchanged = applyQueueMessageEvent(
      state,
      "main",
      event({
        type: "stream.error",
        id: "a",
        status: "failed",
        error: "raw provider response",
      })
    )

    expect(unchanged.items).toEqual(state.items)
    expect(unchanged.items[0].status).toBe("queued")
    expect(unchanged.items[0].error).not.toBe("raw provider response")
  })

  it("is a no-op removal when the completed row was never queued", () => {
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

describe("queueSnapshotCompletedPairs", () => {
  it("extracts completed resultPairID links from queue.messages.snapshot frames", () => {
    const snapshot = event({
      type: "queue.messages.snapshot",
      graphID: "app_eng_owner",
      agentID: "eng-thread",
      data: {
        items: [
          {
            type: "message",
            id: "turn-1",
            messageID: "turn-1",
            status: "completed",
            metadata: { resultPairID: "pair-1" },
          },
          {
            type: "message",
            id: "turn-2",
            messageID: "turn-2",
            status: "running",
            metadata: { resultPairID: "pair-running-ignored" },
          },
          {
            type: "message",
            id: "turn-failed",
            messageID: "turn-failed",
            status: "failed",
            metadata: { resultPairID: "pair-failed-ignored" },
          },
          {
            type: "message",
            id: "turn-canceled",
            messageID: "turn-canceled",
            status: "canceled",
            metadata: { resultPairID: "pair-canceled-ignored" },
          },
          {
            type: "message",
            id: "turn-3",
            messageID: "turn-3",
            graphID: "app_other_owner",
            agentID: "other-thread",
            status: "completed",
            metadata: { resultPairID: "pair-3" },
          },
        ],
      },
    })

    expect(queueSnapshotCompletedPairs(snapshot)).toEqual([
      {
        graphID: "app_eng_owner",
        agentID: "eng-thread",
        turnID: "turn-1",
        pairID: "pair-1",
      },
      {
        graphID: "app_other_owner",
        agentID: "other-thread",
        turnID: "turn-3",
        pairID: "pair-3",
      },
    ])
    expect(
      queueSnapshotCompletedPairs(event({ type: "message", id: "turn-1" }))
    ).toEqual([])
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

  it("plans a retained failed-row patch for a durable message frame", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", id: "a", status: "queued", content: "saved" })
    )
    const patches = planQueueMessage(
      event({
        type: "message",
        agentID: "main",
        id: "a",
        status: "failed",
        content: "saved",
        code: "provider_insufficient_credits",
        retryable: true,
      })
    )
    const state = patches![0].apply(initial)

    expect(state.items).toEqual([
      expect.objectContaining({
        id: "a",
        status: "failed",
        content: "saved",
        code: "provider_insufficient_credits",
        retryable: true,
      }),
    ])
  })

  it("marks a queued row running when its stream starts", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        clientMessageID: "cm-1",
        status: "queued",
      })
    )

    const patches = planQueueMessage(
      event({
        type: "stream.start",
        topic: threadTopic(SELF, "main"),
        clientMessageID: "cm-1",
      })
    )
    const state = patches![0].apply(initial)

    expect(state.items).toHaveLength(1)
    expect(state.items[0].status).toBe("running")
    expect(state.queuedCount).toBe(0)
    expect(state.runningCount).toBe(1)
  })

  it("removes a running row when its stream finishes", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        clientMessageID: "cm-1",
        status: "running",
      })
    )

    const patches = planQueueMessage(
      event({
        type: "stream.done",
        topic: threadTopic(SELF, "main"),
        clientMessageID: "cm-1",
      })
    )
    const state = patches![0].apply(initial)

    expect(state.items).toEqual([])
    expect(state.queuedCount).toBe(0)
    expect(state.runningCount).toBe(0)
  })

  it("marks the only active row running when stream.start omits row identifiers", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        id: "row-1",
        status: "queued",
        content: "queued prompt",
      })
    )

    const patches = planQueueMessage(
      event({
        type: "stream.start",
        topic: threadTopic(SELF, "main"),
      })
    )
    const state = patches![0].apply(initial)

    expect(state.items).toHaveLength(1)
    expect(state.items[0].id).toBe("row-1")
    expect(state.items[0].content).toBe("queued prompt")
    expect(state.items[0].status).toBe("running")
    expect(state.queuedCount).toBe(0)
    expect(state.runningCount).toBe(1)
  })

  it("removes the only active row when stream.done omits row identifiers", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        id: "row-1",
        status: "queued",
      })
    )

    const patches = planQueueMessage(
      event({
        type: "stream.done",
        topic: threadTopic(SELF, "main"),
      })
    )
    const state = patches![0].apply(initial)

    expect(state.items).toEqual([])
    expect(state.queuedCount).toBe(0)
    expect(state.runningCount).toBe(0)
  })

  it("does not guess which row changed when an id-less lifecycle frame is ambiguous", () => {
    let initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        id: "row-1",
        status: "queued",
      })
    )
    initial = applyQueueMessageEvent(
      initial,
      "main",
      event({
        type: "message",
        agentID: "main",
        id: "row-2",
        status: "queued",
      })
    )

    const patches = planQueueMessage(
      event({
        type: "stream.start",
        topic: threadTopic(SELF, "main"),
      })
    )
    const state = patches![0].apply(initial)

    expect(state.items.map((row) => row.id)).toEqual(["row-1", "row-2"])
    expect(state.queuedCount).toBe(2)
    expect(state.runningCount).toBe(0)
  })

  it("falls back to event threadID for id-less stream lifecycle frames", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        id: "row-1",
        status: "queued",
      })
    )

    const patches = planQueueMessage(
      event({
        type: "stream.start",
        topic: userTopic(SELF),
        threadID: "main",
      })
    )
    const state = patches![0].apply(initial)

    expect(patches![0].agentID).toBe("main")
    expect(state.items[0].status).toBe("running")
  })

  it("uses prompt.status as a queue lifecycle fallback for a single active row", () => {
    const initial = applyQueueMessageEvent(
      undefined,
      "main",
      event({
        type: "message",
        agentID: "main",
        id: "row-1",
        status: "queued",
      })
    )

    const runningPatches = planQueueMessage(
      event({
        type: "prompt.status",
        data: { isStreaming: true, sessionID: "main" },
      })
    )
    const runningState = runningPatches![0].apply(initial)
    expect(runningPatches![0].agentID).toBe("main")
    expect(runningState.items[0].status).toBe("running")
    expect(runningState.queuedCount).toBe(0)
    expect(runningState.runningCount).toBe(1)

    const completedPatches = planQueueMessage(
      event({
        type: "prompt.status",
        data: { isStreaming: false, sessionID: "main" },
      })
    )
    const completedState = completedPatches![0].apply(runningState)
    expect(completedState.items).toEqual([])
    expect(completedState.queuedCount).toBe(0)
    expect(completedState.runningCount).toBe(0)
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

  it("ignores message lifecycle frames without identifiers or no resolvable agent id", () => {
    expect(
      planQueueMessage(
        event({
          type: "message",
          agentID: "main",
          status: "queued",
        })
      )
    ).toBeNull()
    expect(
      planQueueMessage(event({ type: "message", id: "a", status: "queued" }))
    ).toBeNull()
  })
})

describe("connectorTypingEventNotices", () => {
  const typingEvent = (data: unknown) =>
    event({ type: "connector.typing", topic: userTopic(SELF), data })

  it("reads the notices pushed for this user", () => {
    const notices = connectorTypingEventNotices(
      typingEvent({
        provider: "telegram",
        sessionIDs: ["external:telegram-1"],
        typing: [
          {
            sessionId: "external:telegram-1",
            senderId: "11",
            senderName: "Maya Chen",
            action: "voice",
            expiresInMs: 6000,
          },
        ],
      }),
      SELF
    )
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      sessionId: "external:telegram-1",
      senderId: "11",
      senderName: "Maya Chen",
      action: "voice",
    })
  })

  it("ignores events that are not this user's typing", () => {
    expect(
      connectorTypingEventNotices(
        event({
          type: "connector.typing",
          topic: userTopic("someone-else"),
          data: {
            typing: [{ sessionId: "s", senderId: "1", action: "typing" }],
          },
        }),
        SELF
      )
    ).toEqual([])
    expect(
      connectorTypingEventNotices(typingEvent({ messages: [] }), SELF)
    ).toEqual([])
    expect(connectorTypingEventNotices(typingEvent(null), SELF)).toEqual([])
  })

  it("drops malformed notices instead of the whole batch", () => {
    const notices = connectorTypingEventNotices(
      typingEvent({
        typing: [
          { sessionId: "", senderId: "1", action: "typing" },
          {
            sessionId: "external:telegram-1",
            senderId: "11",
            action: "typing",
          },
          "not an object",
        ],
      }),
      SELF
    )
    expect(notices.map((n) => n.senderId)).toEqual(["11"])
  })

  it("degrades an unknown action rather than dropping the typer", () => {
    // A newer backend may report an action this build has never heard of; the
    // person is still typing, which is the part that matters.
    const notices = connectorTypingEventNotices(
      typingEvent({
        typing: [
          {
            sessionId: "external:telegram-1",
            senderId: "11",
            action: "juggling",
          },
        ],
      }),
      SELF
    )
    expect(notices[0]?.action).toBe("typing")
  })
})

describe("failure reasons in the reader's language", () => {
  const spanish = es as Record<string, string>
  const t: TranslateFn = (key) => spanish[key] ?? key

  it("translates the whole reply, and says once that the message is saved", () => {
    for (const code of ["space_archived", "response_not_saved"]) {
      const plan = planStreamEvent(
        ChatSocketEventSchema.parse({
          type: "stream.error",
          topic: "thread:t1",
          threadID: "t1",
          code,
          error: "raw",
        }),
        { isLocalEcho: () => false, activeSessionId: "t1", t }
      )
      if (plan.kind !== "rehydrate") throw new Error(plan.kind)
      const { title, message } = toUserFacingError({ code }, t)
      expect(title).not.toBe(toUserFacingError({ code }).title)
      expect(plan.errorMessage).toContain(`**${title}.** ${message}`)
      expect(plan.errorMessage).not.toContain("message is saved")
      expect(
        plan.errorMessage?.endsWith(` ${spanish["Your message is saved."]}`)
      ).toBe(!/message is saved/i.test(toUserFacingError({ code }).message))
    }
  })
})

describe("provider authentication recovery", () => {
  it("maps OpenRouter 401 to safe actionable copy instead of repeating credentials", () => {
    const text = streamErrorDisplayMessage(
      ChatSocketEventSchema.parse({
        type: "stream.error",
        error: "OpenRouter HTTP 401 unauthorized Bearer secret-example-token",
      })
    )
    expect(text).toContain("OpenRouter rejected the API key")
    expect(text).toContain("Settings → Models")
    expect(text).not.toContain("Customize")
    expect(text).not.toContain("secret-example-token")
  })

  it("maps structured provider_authentication_failed events for GM BYOK without raw 401 text", () => {
    const text = streamErrorDisplayMessage(
      ChatSocketEventSchema.parse({
        type: "stream.error",
        code: "provider_authentication_failed",
        error:
          "Your saved GM API key was rejected. Update or remove it in Settings → Models to continue.",
      })
    )
    expect(text).toContain("GM rejected the API key")
    expect(text).toContain("Settings → Models")
  })

  it("recognizes google-ai and generativelanguage aliases on authentication failures", () => {
    for (const raw of [
      "google-ai rejected credentials",
      "generativelanguage API key invalid",
      'POST "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions": 401 Unauthorized',
    ]) {
      const text = streamErrorDisplayMessage(
        ChatSocketEventSchema.parse({
          type: "stream.error",
          code: "provider_authentication_failed",
          error: raw,
        })
      )
      expect(text).toContain("Google AI rejected the API key")
      expect(text).not.toContain("OpenAI")
      expect(text).toContain("Settings → Models")
    }
  })

  it("falls back to generic provider label for untagged provider_authentication_failed", () => {
    const text = streamErrorDisplayMessage(
      ChatSocketEventSchema.parse({
        type: "stream.error",
        code: "provider_authentication_failed",
        error:
          "Ditto couldn't authenticate with the AI provider. Your message is saved while the connection is repaired.",
      })
    )
    expect(text).toContain("The selected AI provider rejected the API key")
    expect(text).toContain("Settings → Models")
  })

  it("maps structured v2 chat failure codes without falling back to generic copy", () => {
    expect(
      streamErrorDisplayMessage(
        ChatSocketEventSchema.parse({
          type: "stream.error",
          code: "turn_interrupted",
          error: "raw detail",
        })
      )
    ).toContain("Ditto was interrupted")

    expect(
      streamErrorDisplayMessage(
        ChatSocketEventSchema.parse({
          type: "stream.error",
          code: "moderation_unavailable",
          error: "raw detail",
        })
      )
    ).toContain("Safety checks are temporarily unavailable")

    expect(
      streamErrorDisplayMessage(
        ChatSocketEventSchema.parse({
          type: "stream.error",
          code: "resource_access_denied",
          error: "SQLSTATE DQ006",
        })
      )
    ).toContain("organization license")
  })

  it("names the person's own key, not Ditto usage or throttling, when it can't pay", () => {
    for (const [code, text] of [
      ["provider_insufficient_credits", "out of credits"],
      ["provider_key_limit_reached", "reached its spending limit"],
    ] as const) {
      const message = streamErrorDisplayMessage(
        event({
          type: "stream.error",
          code,
          error: "429 insufficient_quota: check your quota",
        })
      )
      expect(message).toContain(text)
      expect(message).toContain("Settings → Models")
      expect(message).not.toMatch(/limiting requests|out of usage/)
    }
  })
})

describe("failures with a known cause (DITTO-2829)", () => {
  const reply = (code: string, error = "") =>
    streamErrorDisplayMessage(event({ type: "stream.error", code, error }))

  it("says credits are held instead of blaming the model or provider", () => {
    const text = reply(
      "wallet_funds_reserved",
      "Some of your credits are held for work that's still finishing. Try again in a moment."
    )
    expect(text).toContain("credits are held for work")
    expect(text).toContain("Your message is saved.")
    expect(text).not.toMatch(/choose another model|provider connection/)
  })

  it.each([
    "wallet_funds_reserved",
    "response_not_saved",
    "invalid_prompt",
    "provider_content_filtered",
    "model_privacy_unavailable",
    "model_region_unavailable",
    "fallback_attachment_unsupported",
    "tee_inference_unavailable",
    "space_archived",
    "workspace_access_revoked",
    "space_limit_reached",
    "resource_limit_reached",
    "saved_workflow_limit_reached",
    "active_workflow_limit_reached",
    "workflow_capacity_unavailable",
  ])("gives %s the same reason as the failed-message card", (code) => {
    const card = toUserFacingError({ code })
    const unknown = toUserFacingError({ code: "a_code_nobody_knows" })
    const text = reply(code, "raw detail")

    expect(card.title).not.toBe(unknown.title)
    expect(text).toContain(card.title)
    expect(text).toContain(card.message)
    expect(text.match(/message is saved/g)).toHaveLength(1)
    expect(text).not.toContain("raw detail")
  })

  it("recognizes a rate limit by its code, whatever the text says", () => {
    expect(
      reply(
        "provider_rate_limited",
        "The AI provider is temporarily rate-limited. Your message is saved; retry it in a moment."
      )
    ).toContain("limiting requests right now")
  })

  it("keeps the general reply for a cause nobody knows", () => {
    expect(reply("generation_failed")).toContain("get a reply")
  })
})

describe("neutral stream.done terminals (chat_failure_classification_v2)", () => {
  it("treats stream.done {canceled: true} as stopped even without local stop state and removes the queue row", () => {
    const canceledDone = ChatSocketEventSchema.parse({
      type: "stream.done",
      topic: threadTopic(SELF, MAIN_SESSION_ID),
      threadID: MAIN_SESSION_ID,
      agentID: MAIN_SESSION_ID,
      messageID: "msg-cancel-1",
      turnID: "msg-cancel-1",
      clientMessageID: "cmid-cancel-1",
      data: { canceled: true },
    })

    expect(isStoppedStreamTerminal(canceledDone)).toBe(true)
    const plan = planStreamEvent(canceledDone, {
      isLocalEcho: () => false,
      activeSessionId: MAIN_SESSION_ID,
    })
    expect(plan).toMatchObject({
      kind: "rehydrate",
      errorMessage: STOPPED_REPLY_MESSAGE,
    })

    const initial = applyQueueMessages(undefined, MAIN_SESSION_ID, [
      ChatSocketEventSchema.parse({
        type: "message",
        id: "msg-cancel-1",
        messageID: "msg-cancel-1",
        clientMessageID: "cmid-cancel-1",
        agentID: MAIN_SESSION_ID,
        status: "running",
      }),
    ])
    const patches = planQueueMessage(canceledDone)
    expect(patches).toHaveLength(1)
    const next = patches![0]!.apply(initial)
    expect(next.items).toHaveLength(0)
  })

  it("keeps a requeued turn in queued status when stream.done carries {requeued: true}", () => {
    const requeuedDone = ChatSocketEventSchema.parse({
      type: "stream.done",
      topic: threadTopic(SELF, MAIN_SESSION_ID),
      threadID: MAIN_SESSION_ID,
      agentID: MAIN_SESSION_ID,
      messageID: "msg-requeue-1",
      turnID: "msg-requeue-1",
      clientMessageID: "cmid-requeue-1",
      data: { requeued: true },
    })

    expect(isStoppedStreamTerminal(requeuedDone)).toBe(false)
    const initial = applyQueueMessages(undefined, MAIN_SESSION_ID, [
      ChatSocketEventSchema.parse({
        type: "message",
        id: "msg-requeue-1",
        messageID: "msg-requeue-1",
        clientMessageID: "cmid-requeue-1",
        agentID: MAIN_SESSION_ID,
        status: "running",
      }),
    ])
    const patches = planQueueMessage(requeuedDone)
    expect(patches).toHaveLength(1)
    const next = patches![0]!.apply(initial)
    expect(next.items).toHaveLength(1)
    expect(next.items[0]?.status).toBe("queued")
    expect(next.queuedCount).toBe(1)
    expect(next.runningCount).toBe(0)
  })
})

describe("withStoppedNotice", () => {
  const partial = [{ type: "text", content: "At dusk the garden seems" }]

  it("rebuilds the stopped marker for a saved stopped turn", () => {
    expect(withStoppedNotice(partial, true)).toEqual([
      ...partial,
      { type: "text", content: STOPPED_REPLY_MESSAGE },
    ])
  })

  it("never duplicates the marker the live row already carries", () => {
    const live = [...partial, { type: "text", content: STOPPED_REPLY_MESSAGE }]
    expect(withStoppedNotice(live, true)).toBe(live)
  })

  it("leaves turns that were not stopped untouched", () => {
    expect(withStoppedNotice(partial, false)).toBe(partial)
    expect(withStoppedNotice(partial, undefined)).toBe(partial)
  })
})

// ditto-assistant/ditto-app#3747: a queued message rendered more than once
// when an optimistic row, live frames and a snapshot named it by different
// identifiers. Each case fails on the reducers that keyed snapshots by one
// preferred id and folded a live frame into only the first matching row.
describe("queue row identity across snapshots and live frames (#3747)", () => {
  const SERVER_ID = "6d7c3e7e-0000-4000-8000-000000000001"
  const CLIENT_ID = "client-1"
  const server = (extra: Record<string, unknown> = {}) =>
    event({
      type: "message",
      id: SERVER_ID,
      messageID: SERVER_ID,
      clientMessageID: CLIENT_ID,
      status: "queued",
      content: "hello",
      ...extra,
    })

  it("collapses an optimistic row and its server row inside one snapshot", () => {
    const optimistic = event({
      type: "message",
      id: CLIENT_ID,
      messageID: CLIENT_ID,
      clientMessageID: CLIENT_ID,
      status: "queued",
      content: "hello",
    })
    const state = applyQueueMessages(undefined, "main", [optimistic, server()])
    expect(state.items).toHaveLength(1)
    expect(state.items[0].id).toBe(SERVER_ID)
    expect(state.queuedCount).toBe(1)
  })

  it("collapses rows linked only transitively (client id ↔ server id ↔ message id)", () => {
    const state = applyQueueMessages(undefined, "main", [
      event({ type: "message", clientMessageID: CLIENT_ID, status: "queued" }),
      event({ type: "message", messageID: SERVER_ID, status: "running" }),
      server({ status: "running" }),
      event({ type: "message", id: "other", status: "queued" }),
    ])
    expect(state.items.map((row) => row.id || row.messageID)).toEqual([
      SERVER_ID,
      "other",
    ])
    expect(state.runningCount).toBe(1)
    expect(state.queuedCount).toBe(1)
  })

  it("folds every cached row a live frame names into one", () => {
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", clientMessageID: CLIENT_ID, status: "queued" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      event({ type: "message", messageID: SERVER_ID, status: "running" })
    )
    expect(state.items).toHaveLength(2)
    state = applyQueueMessageEvent(state, "main", server({ status: "running" }))
    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({
      id: SERVER_ID,
      clientMessageID: CLIENT_ID,
      status: "running",
    })
    expect(state.runningCount).toBe(1)
  })

  it("removes every copy when the turn completes", () => {
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", clientMessageID: CLIENT_ID, status: "queued" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      event({ type: "message", messageID: SERVER_ID, status: "running" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      server({ status: "completed" })
    )
    expect(state.items).toEqual([])
    expect(state.runningCount).toBe(0)
  })

  it("keeps a row's ids when a stream frame names it by messageID only", () => {
    const [startPatch] = planQueueMessage(
      event({
        type: "stream.start",
        agentID: "main",
        messageID: SERVER_ID,
        content: "hello",
      })
    )!
    let state = applyQueueMessages(undefined, "main", [server()])
    state = startPatch.apply(state)
    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({
      id: SERVER_ID,
      clientMessageID: CLIENT_ID,
      status: "running",
    })
    // A later frame addressed only by the client id (an ack echo) still finds
    // the row instead of appending a second copy.
    state = applyQueueMessageEvent(
      state,
      "main",
      event({
        type: "message",
        id: CLIENT_ID,
        messageID: CLIENT_ID,
        clientMessageID: CLIENT_ID,
        status: "running",
      })
    )
    expect(state.items).toHaveLength(1)
    expect(state.runningCount).toBe(1)
  })

  it("does not let a snapshot built before a live frame move the row back", () => {
    let state = applyQueueMessages(undefined, "main", [
      server({ updatedAt: "2026-11-03T10:00:00Z" }),
    ])
    state = applyQueueMessageEvent(
      state,
      "main",
      server({ status: "running", updatedAt: "2026-11-03T10:00:02Z" })
    )
    state = applyQueueMessages(state, "main", [
      server({ updatedAt: "2026-11-03T10:00:00Z" }),
    ])
    expect(state.items).toHaveLength(1)
    expect(state.items[0].status).toBe("running")
    expect(state.runningCount).toBe(1)
    expect(state.queuedCount).toBe(0)
  })

  it("compares a late snapshot with the newest of several cached copies", () => {
    // An optimistic row (no stamp) and a live running row (stamped) cached
    // separately because neither frame carried the other's id.
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", clientMessageID: CLIENT_ID, status: "queued" })
    )
    state = applyQueueMessageEvent(
      state,
      "main",
      event({
        type: "message",
        messageID: SERVER_ID,
        status: "running",
        updatedAt: "2026-11-03T10:00:02Z",
      })
    )
    expect(state.items).toHaveLength(2)
    state = applyQueueMessages(state, "main", [
      server({ updatedAt: "2026-11-03T10:00:00Z" }),
    ])
    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({
      id: SERVER_ID,
      clientMessageID: CLIENT_ID,
      status: "running",
    })
    expect(state.runningCount).toBe(1)
    expect(state.queuedCount).toBe(0)
  })

  it("lets a newer snapshot row replace the cached one", () => {
    let state = applyQueueMessages(undefined, "main", [
      server({ status: "running", updatedAt: "2026-11-03T10:00:02Z" }),
    ])
    state = applyQueueMessages(state, "main", [
      server({ status: "failed", updatedAt: "2026-11-03T10:00:05Z" }),
    ])
    expect(state.items[0].status).toBe("failed")
  })

  it("reconciles an optimistic row into the snapshot's server row", () => {
    let state = applyQueueMessageEvent(
      undefined,
      "main",
      event({ type: "message", clientMessageID: CLIENT_ID, status: "queued" })
    )
    state = applyQueueMessages(state, "main", [server()])
    expect(state.items).toHaveLength(1)
    expect(state.items[0].id).toBe(SERVER_ID)
  })
})
