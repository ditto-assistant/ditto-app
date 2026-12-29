import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginSharedAgentsLoading,
  finishSharedAgentsLoading,
  setSharedAgentsRegistry,
} from "@/api/agentShares"
import {
  agentDraftPath,
  AgentDraftSchema,
  deleteAgentDraft as deleteDraftForOwner,
  saveAgentDraft as saveDraftForOwner,
} from "./userDrafts"
import type { AgentDraftMetadata } from "./userDrafts"

const saveAgentDraft = (
  agentID: string,
  kgID: string | null,
  prompt: string,
  metadata?: AgentDraftMetadata
) => saveDraftForOwner(agentID, kgID, prompt, metadata, "test-user")

const deleteAgentDraft = (agentID: string, kgID: string | null) =>
  deleteDraftForOwner(agentID, kgID, "test-user")

it("retains connector operation identity and reply metadata through server draft parsing", () => {
  const metadata = {
    composerMode: "thread",
    connectorSend: {
      actionId: "original-operation",
      payload: "complete-payload",
    },
    connectorRetry: {
      actionId: "previous-uncertain-operation",
      payload: "previous-complete-payload",
    },
    replyTo: {
      messageId: "outside-loaded-page",
      preview: "original quote",
      author: "Synthetic peer",
    },
    mentions: [{ userId: "peer", label: "@peer" }],
    attachments: [
      {
        name: "diagram.png",
        size: 3,
        type: "image/png",
        sha256:
          "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81",
      },
    ],
  }
  expect(
    AgentDraftSchema.parse({ prompt: "draft", metadata }).metadata
  ).toEqual(metadata)
})

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// agentDraftPath
// ============================================================================

describe("agentDraftPath", () => {
  it("builds the agent-scoped draft path", () => {
    expect(agentDraftPath("main", "")).toBe("/api/v5/agents/main/draft?kg=")
    expect(agentDraftPath("agent-123", "app_company_owner")).toBe(
      "/api/v5/agents/agent-123/draft?kg=app_company_owner"
    )
  })

  it("url-encodes the agent id", () => {
    expect(agentDraftPath("a/b c", "app/a b")).toBe(
      "/api/v5/agents/a%2Fb%20c/draft?kg=app%2Fa%20b"
    )
  })

  it("omits the workspace entirely for a server-derived thread", () => {
    // NOT the same as `?kg=`. An explicit kg must match the thread's own
    // persisted workspace or the server answers 409, and a connected-chat
    // session belongs to its connection's graph rather than whatever graph the
    // app has active — so it must not be sent at all.
    expect(agentDraftPath("external:telegram-sim-1", null)).toBe(
      "/api/v5/agents/external%3Atelegram-sim-1/draft"
    )
    expect(agentDraftPath("main", "")).toContain("?kg=")
  })

  it("uses agentOwner instead of kg for shared personal agents", () => {
    setSharedAgentsRegistry([
      {
        id: "shared-agent-draft",
        ownerUid: "owner-uid-9",
        ownerHandle: "alice",
        ownerName: "Alice",
        name: "Shared",
        status: "active",
        mainThreadId: "shared-agent-draft",
        shareId: "share-9",
        role: "editor",
        ownerAccountAnswers: false,
        metadata: {},
        sharedAt: "",
        createdAt: "",
        updatedAt: "",
      },
    ])
    try {
      expect(agentDraftPath("shared-agent-draft", "")).toBe(
        "/api/v5/agents/shared-agent-draft/draft?agentOwner=owner-uid-9"
      )
      // Never combine agentOwner with an explicit workspace kg.
      expect(agentDraftPath("shared-agent-draft", "app_space_owner")).toBe(
        "/api/v5/agents/shared-agent-draft/draft?kg=app_space_owner"
      )
    } finally {
      setSharedAgentsRegistry([])
    }
  })
})

// ============================================================================
// saveAgentDraft
// ============================================================================

describe("saveAgentDraft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    const result = await saveAgentDraft("main", "", "Hello, world!")
    expect(result).toEqual({ ok: undefined })
  })

  it("calls fetchDittoAPI with the agent-scoped draft URL", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("main", "app_company_owner", "test prompt")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/agents/main/draft?kg=app_company_owner")
  })

  it("scopes the URL to different agents", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("alice-agent", "", "test")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v5/agents/alice-agent/draft?kg="
    )

    await saveAgentDraft("bob-agent", "app_b_owner", "test")
    expect(mockFetchDittoAPI.mock.calls[1][0]).toBe(
      "/api/v5/agents/bob-agent/draft?kg=app_b_owner"
    )
  })

  it("keeps the metadata and timestamp the backend echoes back", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { prompt: "test" } })

    await saveAgentDraft("main", "", "test")

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    // `updatedAt` and `metadata` used to be parsed and thrown away. They are
    // load-bearing now: the timestamp is how a late GET is compared against
    // the device's local mirror, and the metadata carries the reply context
    // and attachment references that make a restored draft usable.
    expect(
      schema.parse({
        agentID: "main",
        prompt: "test",
        metadata: { replyTo: { messageId: "m-1", preview: "which build?" } },
        updatedAt: "2026-07-22T21:38:44Z",
      })
    ).toEqual({
      agentID: "main",
      kgID: "",
      prompt: "test",
      metadata: { replyTo: { messageId: "m-1", preview: "which build?" } },
      updatedAt: Date.parse("2026-07-22T21:38:44Z"),
    })
  })

  it("reports an unknown age rather than a wrong one for an older backend", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { prompt: "test" } })
    await saveAgentDraft("main", "", "test")
    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    // 0, not "now": a draft of unknown age must LOSE to any local edit, and
    // defaulting to the current time would make it win every comparison.
    expect(schema.parse({ prompt: "test" })).toMatchObject({ updatedAt: 0 })
    expect(
      schema.parse({ prompt: "test", updatedAt: "not a date" })
    ).toMatchObject({ updatedAt: 0 })
  })

  it("passes draft metadata through to the backend", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await saveAgentDraft("external:telegram-1", null, "caption", {
      attachments: [{ name: "shot.png", size: 12, type: "image/png" }],
      composerMode: "thread",
    })
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({
      prompt: "caption",
      metadata: {
        attachments: [{ name: "shot.png", size: 12, type: "image/png" }],
        composerMode: "thread",
      },
    })
  })

  it("survives the page being discarded mid-write", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await saveAgentDraft("main", "", "typed just before unload")
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    // Without keepalive the browser cancels the unload flush and the server
    // copy of the user's unsent text stays stale.
    expect(options.keepalive).toBe(true)
  })

  it("uses PATCH method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("main", "", "test prompt")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("PATCH")
  })

  it("sends prompt in body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await saveAgentDraft("main", "", "Hello, how are you?")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt: "Hello, how are you?" })
  })

  it("sends prompt with special characters", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const prompt = "Hello! How's the weather? 🌤️ <script>alert('test')</script>"

    await saveAgentDraft("main", "", prompt)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt })
  })

  it("sends very long prompt", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const prompt = "a".repeat(10000)

    await saveAgentDraft("main", "", prompt)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ prompt })
  })

  it("returns error result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

    const result = await saveAgentDraft("main", "", "test")
    expect(result).toEqual({ err: "Network error" })
  })
})

// ============================================================================
// deleteAgentDraft
// ============================================================================

describe("deleteAgentDraft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("calls fetchDittoAPI with the agent-scoped draft URL and DELETE", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await deleteAgentDraft("main", "app_company_owner")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/agents/main/draft?kg=app_company_owner")
    expect(options.method).toBe("DELETE")
    expect(options.body).toBeUndefined()
  })

  it("returns the result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    const result = await deleteAgentDraft("agent-9", "")
    expect(result).toEqual({ ok: undefined })
  })

  it("waits for the shared-agents registry when loading before PATCH/DELETE", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const release = beginSharedAgentsLoading()
    try {
      const savePromise = saveAgentDraft("shared-draft-loading", "", "hello")
      const deletePromise = deleteAgentDraft("shared-draft-loading", "")

      await Promise.resolve()
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()

      setSharedAgentsRegistry([
        {
          id: "shared-draft-loading",
          ownerUid: "owner-uid-11",
          ownerHandle: "alice",
          ownerName: "Alice",
          name: "Shared",
          status: "active",
          mainThreadId: "shared-draft-loading",
          shareId: "share-11",
          role: "editor",
          ownerAccountAnswers: false,
          metadata: {},
          sharedAt: "",
          createdAt: "",
          updatedAt: "",
        },
      ])
      release()

      await Promise.all([savePromise, deletePromise])
      expect(mockFetchDittoAPI).toHaveBeenNthCalledWith(
        1,
        "/api/v5/agents/shared-draft-loading/draft?agentOwner=owner-uid-11",
        AgentDraftSchema,
        expect.objectContaining({ method: "PATCH" })
      )
      expect(mockFetchDittoAPI).toHaveBeenNthCalledWith(
        2,
        "/api/v5/agents/shared-draft-loading/draft?agentOwner=owner-uid-11",
        expect.anything(),
        expect.objectContaining({ method: "DELETE" })
      )
    } finally {
      finishSharedAgentsLoading()
      setSharedAgentsRegistry([])
    }
  })
})

it("retains a minimal owned editor snapshot and rejects non-owned snapshot metadata", () => {
  const editingMessage = {
    id: "canonical-row",
    messageId: "canonical-message",
    isFromSelf: true,
    sentAt: "2026-12-01T12:00:00Z",
    senderId: "self",
    senderName: "Synthetic owner",
    editedAt: "",
  }
  const metadata = {
    editingMessageId: editingMessage.messageId,
    editingMessage,
  }
  expect(
    AgentDraftSchema.parse({ prompt: "Saved edit", metadata }).metadata
  ).toEqual(metadata)
  expect(
    AgentDraftSchema.safeParse({
      prompt: "Saved edit",
      metadata: {
        ...metadata,
        editingMessage: { ...editingMessage, isFromSelf: false },
      },
    }).success
  ).toBe(false)
})
