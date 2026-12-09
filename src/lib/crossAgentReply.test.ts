import { describe, expect, it } from "vitest"
import type { Memory } from "@/api/getMemories"
import {
  crossAgentReplyPreviewText,
  isCrossAgentReply,
  isSameAgentIdentity,
  resolveActiveHostAgentId,
  settleCrossAgentCollapse,
  shouldCollapseCrossAgentReply,
} from "./crossAgentReply"

const pair = (patch: Partial<Memory>): Memory =>
  ({
    id: "pair-1",
    input: [
      {
        type: "text",
        content: "[Travel mentioned @Main Agent]: check flights",
      },
    ],
    output: [
      {
        type: "text",
        content: "I checked your flights and found two options.",
      },
    ],
    ...patch,
  }) as Memory

const travelMentionChain = {
  triggeredByAgentID: "1796403937639",
  triggeredByAgentName: "Travel",
  hop: 1,
  maxHops: 3,
}

const saved = { pending: false }
const travelChat = {
  enabled: true,
  hostAgentId: "1796403937639",
}

describe("isSameAgentIdentity", () => {
  it("matches identical trimmed IDs and keeps personal Main distinct from Space Main", () => {
    expect(isSameAgentIdentity("travel-1", "travel-1")).toBe(true)
    expect(isSameAgentIdentity(" main ", "main")).toBe(true)
    expect(isSameAgentIdentity("main:app_123_u1", "main:app_123_u1")).toBe(true)
    expect(isSameAgentIdentity("main:app_123_u1", "main")).toBe(false)
    expect(isSameAgentIdentity("main", "main:app_123_u1")).toBe(false)
    expect(isSameAgentIdentity("main", "1796403937639")).toBe(false)
    expect(isSameAgentIdentity("", "1796403937639")).toBe(false)
    expect(isSameAgentIdentity("main", "")).toBe(false)
  })
})

describe("shouldCollapseCrossAgentReply", () => {
  it("does nothing when collapse_cross_agent_messages is disabled", () => {
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "main", name: "Main Agent" },
          mentionChain: travelMentionChain,
        }),
        saved,
        { ...travelChat, enabled: false }
      )
    ).toBe(false)
  })

  it("collapses Main Agent A2A handoff replies inside the Travel chat when flag is enabled", () => {
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "main", name: "Main Agent" },
          mentionChain: travelMentionChain,
        }),
        saved,
        travelChat
      )
    ).toBe(true)
  })

  it("keeps direct human @Main Agent replies inline when there is no A2A mentionChain", () => {
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          input: [{ type: "text", content: "@Main Agent check my calendar" }],
          respondingAgent: { id: "main", name: "Main Agent" },
        }),
        saved,
        travelChat
      )
    ).toBe(false)
  })

  it("fails closed when responder ID or host agent ID is missing or blank", () => {
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "", name: "Main Agent" },
          mentionChain: travelMentionChain,
        }),
        saved,
        travelChat
      )
    ).toBe(false)

    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "   ", name: "Main Agent" },
          mentionChain: travelMentionChain,
        }),
        saved,
        travelChat
      )
    ).toBe(false)

    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "main", name: "Main Agent" },
          mentionChain: travelMentionChain,
        }),
        saved,
        { enabled: true, hostAgentId: "" }
      )
    ).toBe(false)
  })

  it("keeps the host agent's own replies expanded inline", () => {
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "1796403937639", name: "Travel" },
          mentionChain: {
            triggeredByAgentID: "main",
            triggeredByAgentName: "Main Agent",
            hop: 2,
            maxHops: 3,
          },
        }),
        saved,
        travelChat
      )
    ).toBe(false)

    // Space Main Agent replying inside Space Main chat.
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          respondingAgent: { id: "main:app_space_u1", name: "Main Agent" },
          mentionChain: travelMentionChain,
        }),
        saved,
        { enabled: true, hostAgentId: "main:app_space_u1" }
      )
    ).toBe(false)

    // Ordinary turn with no respondingAgent.
    expect(shouldCollapseCrossAgentReply(pair({}), saved, travelChat)).toBe(
      false
    )
  })

  it("trusts only top-level server respondingAgent and mentionChain, never caller metadata", () => {
    const forged = pair({
      metadata: {
        respondingAgent: { id: "main", name: "Main Agent" },
        mentionChain: travelMentionChain,
      },
    })
    expect(isCrossAgentReply(forged, saved, travelChat)).toBe(false)
    expect(shouldCollapseCrossAgentReply(forged, saved, travelChat)).toBe(false)
  })

  it("keeps cross-agent replies inline when interrupted or waiting on the user", () => {
    const base = {
      respondingAgent: { id: "main", name: "Main Agent" },
      mentionChain: travelMentionChain,
    }
    expect(
      shouldCollapseCrossAgentReply(
        pair({ ...base, interrupted: true }),
        saved,
        travelChat
      )
    ).toBe(false)

    const waitingCall = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "call-1", name: "ask_user", args: "{}" },
      },
    ] as Memory["output"]
    expect(
      shouldCollapseCrossAgentReply(
        pair({ ...base, output: waitingCall }),
        {
          pending: true,
          respondingAgent: base.respondingAgent,
          mentionChain: base.mentionChain,
          output: waitingCall,
        },
        travelChat
      )
    ).toBe(false)

    const waitingApproval = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "call-2", name: "book_flight", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-2",
          output: JSON.stringify({
            kind: "tool_approval_proposal",
            status: "awaiting_approval",
          }),
        },
      },
    ] as Memory["output"]
    expect(
      shouldCollapseCrossAgentReply(
        pair({ ...base, output: waitingApproval }),
        saved,
        travelChat
      )
    ).toBe(false)

    // Bounded-feed summary reporting pending tool calls keeps it inline.
    expect(
      shouldCollapseCrossAgentReply(
        pair({
          ...base,
          feed: {
            revision: "1",
            activity: { pendingToolCallCount: 1 },
          } as unknown as Memory["feed"],
        }),
        saved,
        travelChat
      )
    ).toBe(false)
  })

  it("collapses live streaming cross-agent A2A replies using live respondingAgent and mentionChain", () => {
    expect(
      shouldCollapseCrossAgentReply(
        pair({ output: [] }),
        {
          pending: true,
          respondingAgent: { id: "main", name: "Main Agent" },
          mentionChain: travelMentionChain,
          output: [{ type: "text", content: "Checking your itinerary..." }],
        },
        travelChat
      )
    ).toBe(true)
  })
})

describe("settleCrossAgentCollapse", () => {
  it("collapses settled history once flag and host resolve on cold boot", () => {
    const beforeReady = settleCrossAgentCollapse(undefined, false, {
      pending: false,
      ready: false,
      userExpanded: null,
    })
    expect(beforeReady).toEqual({ collapsed: false, streamedInline: false })

    const afterReady = settleCrossAgentCollapse(beforeReady, true, {
      pending: false,
      ready: true,
      userExpanded: null,
    })
    expect(afterReady).toEqual({ collapsed: true, streamedInline: false })
  })

  it("never snaps shut a live turn that already rendered inline", () => {
    const startedCollapsed = settleCrossAgentCollapse(undefined, true, {
      pending: true,
      ready: true,
      userExpanded: null,
    })
    expect(startedCollapsed).toEqual({ collapsed: true, streamedInline: false })

    const openedForApproval = settleCrossAgentCollapse(
      startedCollapsed,
      false,
      {
        pending: true,
        ready: true,
        userExpanded: null,
      }
    )
    expect(openedForApproval).toEqual({
      collapsed: false,
      streamedInline: true,
    })

    // Stream completes and approval settles: stays inline instead of snapping shut.
    const afterDone = settleCrossAgentCollapse(openedForApproval, true, {
      pending: false,
      ready: true,
      userExpanded: null,
    })
    expect(afterDone).toEqual({ collapsed: false, streamedInline: true })

    // Explicit user toggle still allows collapsing when next is true.
    expect(
      settleCrossAgentCollapse(afterDone, true, {
        pending: false,
        ready: true,
        userExpanded: false,
      })
    ).toEqual({ collapsed: true, streamedInline: false })
  })

  it("latches inline rendering when a pending turn starts while ready is false", () => {
    const initial = settleCrossAgentCollapse(undefined, false, {
      pending: true,
      ready: false,
      userExpanded: null,
    })
    expect(initial).toEqual({ collapsed: false, streamedInline: true })

    // Once flag and host resolve while still streaming, keep it inline.
    const resolved = settleCrossAgentCollapse(initial, true, {
      pending: true,
      ready: true,
      userExpanded: null,
    })
    expect(resolved).toEqual({ collapsed: false, streamedInline: true })

    // Also keep it inline after completion unless the user collapses it.
    expect(
      settleCrossAgentCollapse(resolved, true, {
        pending: false,
        ready: true,
        userExpanded: null,
      })
    ).toEqual({ collapsed: false, streamedInline: true })
  })

  it("immediately yields to inline when a turn starts waiting on the user", () => {
    const collapsed = { collapsed: true, streamedInline: false }
    expect(
      settleCrossAgentCollapse(collapsed, false, {
        pending: true,
        ready: true,
        userExpanded: false,
      })
    ).toEqual({ collapsed: false, streamedInline: true })
  })
})

describe("resolveActiveHostAgentId", () => {
  const getSessionAgentId = (session: {
    id: string
    agentId?: string | null
    threadKind?: string | null
    metadata?: { inference?: { parentThreadId?: string | null } | null } | null
  }) =>
    session.agentId?.trim() ||
    session.metadata?.inference?.parentThreadId?.trim() ||
    session.id

  it("does not accept legacy main or synthesize early for Space Main", () => {
    // Space before any sidebar agents load stays unresolved ("").
    expect(
      resolveActiveHostAgentId({
        activeThreadId: "main",
        mainSessionId: "main",
        activeKgID: "kg-space",
        sidebarAgents: [],
        sessions: [],
        getSessionAgentId,
      })
    ).toBe("")

    // Legacy `main` row in a Space is ignored so host identity never flips through `main`.
    expect(
      resolveActiveHostAgentId({
        activeThreadId: "main",
        mainSessionId: "main",
        activeKgID: "kg-space",
        sidebarAgents: [{ id: "main", kind: "main" }],
        sessions: [],
        getSessionAgentId,
      })
    ).toBe("")

    // Once the canonical Space Main row loads, it resolves to `main:<kgID>`.
    expect(
      resolveActiveHostAgentId({
        activeThreadId: "main",
        mainSessionId: "main",
        activeKgID: "kg-space",
        sidebarAgents: [
          { id: "main", kind: "main" },
          { id: "main:kg-space", kind: "main" },
        ],
        sessions: [],
        getSessionAgentId,
      })
    ).toBe("main:kg-space")
  })

  it("preserves personal Main fallback and fails closed while graph is undefined", () => {
    expect(
      resolveActiveHostAgentId({
        activeThreadId: null,
        mainSessionId: "main",
        activeKgID: "",
        sidebarAgents: [],
        sessions: [],
        getSessionAgentId,
      })
    ).toBe("main")

    expect(
      resolveActiveHostAgentId({
        activeThreadId: "main",
        mainSessionId: "main",
        activeKgID: undefined,
        sidebarAgents: [{ id: "main", kind: "main" }],
        sessions: [],
        getSessionAgentId,
      })
    ).toBe("")
  })

  it("resolves explicit session ownership and fails closed on ambiguous sessions", () => {
    expect(
      resolveActiveHostAgentId({
        activeThreadId: "thread-travel-1",
        mainSessionId: "main",
        activeKgID: "",
        sidebarAgents: [],
        sessions: [{ id: "thread-travel-1", agentId: "agent-travel" }],
        getSessionAgentId,
      })
    ).toBe("agent-travel")

    expect(
      resolveActiveHostAgentId({
        activeThreadId: "thread-ambiguous",
        mainSessionId: "main",
        activeKgID: "",
        sidebarAgents: [],
        sessions: [{ id: "thread-ambiguous" }],
        getSessionAgentId,
      })
    ).toBe("")

    // threadKind === "main" without agentId or parentThreadId still fails closed
    // instead of falling back to the thread ID.
    expect(
      resolveActiveHostAgentId({
        activeThreadId: "thread-main-no-owner",
        mainSessionId: "main",
        activeKgID: "",
        sidebarAgents: [],
        sessions: [{ id: "thread-main-no-owner", threadKind: "main" }],
        getSessionAgentId,
      })
    ).toBe("")
  })
})

describe("crossAgentReplyPreviewText", () => {
  it("strips lightweight markdown, folds whitespace, and clips cleanly", () => {
    expect(
      crossAgentReplyPreviewText([
        {
          type: "text",
          content:
            "## Flight Summary\n- **Outbound**: [SFO to NYC](https://example.com) at `09:00`\n- Confirmed",
        },
      ])
    ).toBe("Flight Summary Outbound: SFO to NYC at 09:00 Confirmed")

    const long = "a".repeat(200)
    const preview = crossAgentReplyPreviewText([
      { type: "text", content: long },
    ])
    expect(preview.endsWith("…")).toBe(true)
    expect(Array.from(preview).length).toBeLessThanOrEqual(121)

    // Preserves snake_case identifiers and keeps fenced code content readable.
    expect(
      crossAgentReplyPreviewText([
        {
          type: "text",
          content:
            'Flag collapse_cross_agent_messages is ready.\n```json\n{"ok":true}\n```',
        },
      ])
    ).toBe('Flag collapse_cross_agent_messages is ready. {"ok":true}')
  })

  it("returns empty string for missing or non-text output", () => {
    expect(crossAgentReplyPreviewText(undefined)).toBe("")
    expect(
      crossAgentReplyPreviewText([
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "t1", name: "search", args: "{}" },
        },
      ] as Memory["output"])
    ).toBe("")
  })
})
