import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GroupChatMessage, GroupChatSummary } from "@/api/groupChats"
import {
  activeGroupChatId,
  applyGroupChatRealtimeEvent,
  clearActiveGroupChat,
  clearGroupChatStreams,
  GROUP_CHAT_MESSAGES_QUERY_KEY,
  GROUP_CHAT_QUERY_KEY,
  groupChatStreamsFor,
  selectGroupChat,
} from "@/lib/groupChatState"
import {
  requestMainAgent,
  requestNewChat,
  requestThreadView,
} from "@/hooks/useHomeScreen"
import { setTestFlags } from "@/test/featureFlags"

const mockPostMessage = vi.fn()
const mockAddParticipant = vi.fn()
const mockRemoveParticipant = vi.fn()
const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/hooks/useThreads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useThreads")>()),
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-alice", email: "alice@omniaura.ai" }),
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/contexts/ChatSocketContext", () => ({
  useChatSocket: () => ({
    client: () => ({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
    }),
  }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

vi.mock("@/api/groupChats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/groupChats")>()
  return {
    ...actual,
    postGroupChatMessage: (...args: unknown[]) => mockPostMessage(...args),
    addGroupChatParticipant: (...args: unknown[]) =>
      mockAddParticipant(...args),
    removeGroupChatParticipant: (...args: unknown[]) =>
      mockRemoveParticipant(...args),
  }
})

import GroupChatSurface from "./GroupChatSurface"
import { useGroupChats } from "@/hooks/useGroupChats"

const sampleGroupChat: GroupChatSummary = {
  id: "group:gc-1",
  threadUserId: "user-alice",
  title: "Research & Writing Crew",
  status: "active",
  kgId: "",
  creatorUid: "user-alice",
  canManageParticipants: true,
  turnPolicy: {
    mode: "addressed_or_lead",
    maxAgentHops: 2,
    maxRepliesPerTurn: 4,
    allowAgentToAgent: true,
  },
  participants: [
    {
      id: "p-1",
      participantType: "human",
      participantId: "user-alice",
      agentUserId: "",
      agentKgId: "",
      role: "creator",
      name: "Alice",
      username: "alice",
      email: "alice@omniaura.ai",
      addedByUid: "user-alice",
      createdAt: "2026-11-29T10:00:00Z",
    },
    {
      id: "p-2",
      participantType: "human",
      participantId: "user-omar",
      agentUserId: "",
      agentKgId: "",
      role: "member",
      name: "Omar",
      username: "omar",
      email: "omar@omniaura.ai",
      addedByUid: "user-alice",
      createdAt: "2026-11-29T10:00:00Z",
    },
    {
      id: "p-3",
      participantType: "agent",
      participantId: "ag-researcher",
      agentUserId: "user-alice",
      agentKgId: "",
      role: "lead",
      name: "Researcher",
      username: "",
      email: "",
      addedByUid: "user-alice",
      createdAt: "2026-11-29T10:00:00Z",
    },
    {
      id: "p-4",
      participantType: "agent",
      participantId: "ag-writer",
      agentUserId: "user-alice",
      agentKgId: "",
      role: "member",
      name: "Writer",
      username: "",
      email: "",
      addedByUid: "user-alice",
      createdAt: "2026-11-29T10:00:00Z",
    },
  ],
  createdAt: "2026-11-29T10:00:00Z",
  updatedAt: "2026-11-29T10:05:00Z",
}

const sampleMessages: GroupChatMessage[] = [
  {
    id: "m-1",
    threadId: "group:gc-1",
    threadUserId: "user-alice",
    authorType: "human",
    authorUid: "user-omar",
    authorAgentId: "",
    authorAgentKgId: "",
    authorName: "Omar",
    authorUsername: "omar",
    content: "Researcher and Writer, share your ideas.",
    replyToMessageId: "",
    turnRootMessageId: "m-1",
    hop: 0,
    mentionedAgentIds: [],
    status: "sent",
    clientMessageId: "",
    createdAt: "2026-11-29T10:01:00Z",
  },
  {
    id: "m-2",
    threadId: "group:gc-1",
    threadUserId: "user-alice",
    authorType: "agent",
    authorUid: "",
    authorAgentId: "ag-researcher",
    authorAgentKgId: "",
    authorName: "Researcher",
    authorUsername: "",
    content: "Local-first keeps every interaction snappy.",
    replyToMessageId: "m-1",
    turnRootMessageId: "m-1",
    hop: 1,
    mentionedAgentIds: [],
    status: "sent",
    clientMessageId: "",
    createdAt: "2026-11-29T10:01:05Z",
  },
  {
    id: "m-3",
    threadId: "group:gc-1",
    threadUserId: "user-alice",
    authorType: "agent",
    authorUid: "",
    authorAgentId: "ag-writer",
    authorAgentKgId: "",
    authorName: "Writer",
    authorUsername: "",
    content: "Headline: Instant software, zero spinner tax.",
    replyToMessageId: "m-2",
    turnRootMessageId: "m-1",
    hop: 2,
    mentionedAgentIds: [],
    status: "sent",
    clientMessageId: "",
    createdAt: "2026-11-29T10:01:10Z",
  },
]

describe("GroupChatSurface", () => {
  beforeEach(() => {
    setTestFlags({ agent_group_chats: true })
    clearActiveGroupChat()
    clearGroupChatStreams()
    mockPostMessage.mockReset()
    mockAddParticipant.mockReset()
    mockRemoveParticipant.mockReset()
    mockFetchDittoAPIOrThrow.mockReset()
    mockFetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("/messages")) return { items: sampleMessages }
      if (url.includes("/api/v5/group-chats/")) return sampleGroupChat
      if (url.includes("/api/v5/chat-agents")) return { agents: [] }
      return { items: [sampleGroupChat] }
    })
  })

  afterEach(() => {
    clearActiveGroupChat()
    clearGroupChatStreams()
  })

  it("renders attributed human and agent messages and toggles participants panel", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(
      [GROUP_CHAT_QUERY_KEY, "group:gc-1", "user-alice"],
      sampleGroupChat
    )
    queryClient.setQueryData(
      [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1", 200, "user-alice"],
      { items: sampleMessages }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatSurface threadId="group:gc-1" />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(screen.getByText("Research & Writing Crew")).toBeTruthy()
    })
    expect(screen.getByText("Omar")).toBeTruthy()
    expect(screen.getByText("@omar")).toBeTruthy()
    expect(screen.getByText("Researcher")).toBeTruthy()
    expect(screen.getByText("Writer")).toBeTruthy()
    expect(
      screen.getByText("Headline: Instant software, zero spinner tax.")
    ).toBeTruthy()

    // Toggle participants panel and verify creator management controls render.
    const toggle = screen.getByTestId("group-chat-participants-toggle")
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(screen.getByTestId("group-chat-participants-panel")).toBeTruthy()
    })
    expect(
      screen.getByPlaceholderText("Invite by @handle or email")
    ).toBeTruthy()
    expect(screen.getByLabelText("Remove Omar")).toBeTruthy()
  })

  it("applies realtime group.stream and group.message events into the cache", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData([GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1"], {
      items: sampleMessages,
    })

    expect(
      applyGroupChatRealtimeEvent(
        {
          type: "group.stream.start",
          topic: "thread:user-alice\x00group:gc-1",
          eventID: "1",
          id: "",
          clientMessageID: "",
          threadID: "group:gc-1",
          agentID: "group:gc-1",
          chatAgentID: "ag-writer",
          agentTitle: "Writer",
          streamID: "stream-1",
          content: "",
        } as never,
        queryClient
      )
    ).toBe(true)

    const newMsg: GroupChatMessage = {
      ...sampleMessages[2]!,
      id: "m-4",
      content: "Live websocket reply from Writer!",
    }
    expect(
      applyGroupChatRealtimeEvent(
        {
          type: "group.message",
          topic: "thread:user-alice\x00group:gc-1",
          eventID: "2",
          id: "m-4",
          clientMessageID: "",
          threadID: "group:gc-1",
          agentID: "group:gc-1",
          data: newMsg,
        } as never,
        queryClient
      )
    ).toBe(true)

    const cached = queryClient.getQueryData<{ items: GroupChatMessage[] }>([
      GROUP_CHAT_MESSAGES_QUERY_KEY,
      "group:gc-1",
    ])
    expect(cached?.items.map((m) => m.id)).toEqual(["m-1", "m-2", "m-3", "m-4"])
  })

  it("expires orphaned group streams automatically without requiring another event", () => {
    vi.useFakeTimers()
    try {
      const queryClient = new QueryClient()
      applyGroupChatRealtimeEvent(
        {
          type: "group.stream.start",
          topic: "thread:user-alice\x00group:gc-1",
          eventID: "10",
          id: "",
          clientMessageID: "",
          threadID: "group:gc-1",
          agentID: "group:gc-1",
          chatAgentID: "ag-researcher",
          agentTitle: "Researcher",
          streamID: "stream-orphan",
          content: "",
        } as never,
        queryClient
      )
      flush()
      expect(groupChatStreamsFor("group:gc-1")).toHaveLength(1)

      vi.advanceTimersByTime(2 * 60 * 1000 + 10)
      flush()
      expect(groupChatStreamsFor("group:gc-1")).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("ignores mismatched event.threadID cache writes and falls back to invalidation", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData([GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1"], {
      items: sampleMessages,
    })
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")

    const spoofedMsg: GroupChatMessage = {
      ...sampleMessages[2]!,
      id: "m-spoof",
      threadId: "group:gc-1",
      content: "Should not append when event.threadID disagrees",
    }
    applyGroupChatRealtimeEvent(
      {
        type: "group.message",
        topic: "thread:user-alice\x00group:gc-other",
        eventID: "11",
        id: "m-spoof",
        clientMessageID: "",
        threadID: "group:gc-other",
        agentID: "group:gc-other",
        data: spoofedMsg,
      } as never,
      queryClient
    )

    const cached = queryClient.getQueryData<{ items: GroupChatMessage[] }>([
      GROUP_CHAT_MESSAGES_QUERY_KEY,
      "group:gc-1",
    ])
    expect(cached?.items.map((m) => m.id)).toEqual(["m-1", "m-2", "m-3"])
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-other"],
    })
  })

  it("inserts late group.message events in chronological createdAt order", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData([GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1"], {
      items: [sampleMessages[0]!, sampleMessages[2]!],
    })
    applyGroupChatRealtimeEvent(
      {
        type: "group.message",
        topic: "thread:user-alice\x00group:gc-1",
        eventID: "12",
        id: "m-2",
        clientMessageID: "",
        threadID: "group:gc-1",
        agentID: "group:gc-1",
        data: sampleMessages[1]!,
      } as never,
      queryClient
    )
    const cached = queryClient.getQueryData<{ items: GroupChatMessage[] }>([
      GROUP_CHAT_MESSAGES_QUERY_KEY,
      "group:gc-1",
    ])
    expect(cached?.items.map((m) => m.id)).toEqual(["m-1", "m-2", "m-3"])
  })

  it("shows a truthful error with Retry when transcript loading fails", async () => {
    mockFetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("/messages")) throw new Error("network down")
      if (url.includes("/api/v5/group-chats/")) return sampleGroupChat
      return { items: [sampleGroupChat], nextCursor: "" }
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatSurface threadId="group:gc-1" />
      </QueryClientProvider>
    ))
    await waitFor(() => {
      expect(
        screen.getByText("Could not load this conversation’s messages.")
      ).toBeTruthy()
    })
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
  })

  it("paginates useGroupChats across multiple pages beyond 50 chats", async () => {
    const allChats = Array.from({ length: 60 }, (_, idx) => ({
      ...sampleGroupChat,
      id: `group:gc-${idx + 1}`,
      title: `Crew ${idx + 1}`,
    }))
    mockFetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("cursor=page-2")) {
        return { items: allChats.slice(50), nextCursor: "" }
      }
      return { items: allChats.slice(0, 50), nextCursor: "page-2" }
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    function Harness() {
      const q = useGroupChats()
      return (
        <div data-testid="count">{q.isSuccess ? q.data.items.length : 0}</div>
      )
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await waitFor(() => {
      expect(screen.getByTestId("count").textContent).toBe("60")
    })
  })

  it("persists composer drafts across remounts and avoids yanking scrolled-up readers", async () => {
    window.localStorage.clear()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(
      [GROUP_CHAT_QUERY_KEY, "group:gc-1", "user-alice"],
      sampleGroupChat
    )
    queryClient.setQueryData(
      [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1", 200, "user-alice"],
      { items: sampleMessages }
    )

    const first = render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatSurface threadId="group:gc-1" />
      </QueryClientProvider>
    ))
    const input = screen.getByTestId(
      "group-chat-composer-input"
    ) as HTMLTextAreaElement
    fireEvent.input(input, { target: { value: "unsent durable draft" } })
    first.unmount()

    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatSurface threadId="group:gc-1" />
      </QueryClientProvider>
    ))
    const restored = screen.getByTestId(
      "group-chat-composer-input"
    ) as HTMLTextAreaElement
    expect(restored.value).toBe("unsent durable draft")

    // Simulate reader scrolled 300px above the bottom, then receive a new delta.
    const scroller = screen.getByTestId("group-chat-messages")
    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      value: 1000,
    })
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: 400,
    })
    scroller.scrollTop = 200
    fireEvent.scroll(scroller)

    applyGroupChatRealtimeEvent(
      {
        type: "group.stream.delta",
        topic: "thread:user-alice:group:gc-1",
        eventID: "ev-scroll-1",
        id: "ev-scroll-1",
        clientMessageID: "",
        messageID: "",
        streamID: "stream-scroll",
        graphID: "",
        threadID: "group:gc-1",
        agentID: "group:gc-1",
        chatAgentID: "agent-researcher",
        agentTitle: "Researcher",
        authorUID: "user-alice",
        role: "agent",
        content: "more streaming output",
        status: "",
        seq: 1,
        sequence: 1,
        createdAt: "2026-11-29T10:05:00Z",
        data: {
          threadId: "group:gc-1",
          authorAgentId: "agent-researcher",
          authorName: "Researcher",
          delta: "more streaming output",
        },
        metadata: {},
      } as Parameters<typeof applyGroupChatRealtimeEvent>[0],
      queryClient
    )
    flush()
    expect(scroller.scrollTop).toBe(200)
    window.localStorage.clear()
  })

  it("clears active group chat when navigating to a regular thread via requestThreadView, requestMainAgent, or requestNewChat", () => {
    selectGroupChat("group:gc-1")
    flush()
    expect(activeGroupChatId()).toBe("group:gc-1")
    requestThreadView()
    flush()
    expect(activeGroupChatId()).toBeNull()

    selectGroupChat("group:gc-1")
    flush()
    expect(activeGroupChatId()).toBe("group:gc-1")
    requestMainAgent()
    flush()
    expect(activeGroupChatId()).toBeNull()

    selectGroupChat("group:gc-1")
    flush()
    expect(activeGroupChatId()).toBe("group:gc-1")
    requestNewChat()
    flush()
    expect(activeGroupChatId()).toBeNull()
  })

  it("preserves both the failed message and newer typing when a send fails", async () => {
    let rejectSend!: (err: Error) => void
    mockPostMessage.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectSend = reject
        })
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(
      [GROUP_CHAT_QUERY_KEY, "group:gc-1", "user-alice"],
      sampleGroupChat
    )
    queryClient.setQueryData(
      [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1", 200, "user-alice"],
      { items: sampleMessages }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatSurface threadId="group:gc-1" />
      </QueryClientProvider>
    ))
    const input = screen.getByTestId(
      "group-chat-composer-input"
    ) as HTMLTextAreaElement
    fireEvent.input(input, { target: { value: "first message" } })
    flush()
    fireEvent.submit(input.closest("form")!)
    await waitFor(() => {
      expect(mockPostMessage).toHaveBeenCalledTimes(1)
    })

    fireEvent.input(input, { target: { value: "second thought" } })
    flush()

    rejectSend(new Error("send failed"))
    await waitFor(() => {
      expect(input.value).toBe("first message\nsecond thought")
    })
  })

  it("clears a lone anonymous placeholder stream when a durable agent message arrives without streamID", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(
      [GROUP_CHAT_MESSAGES_QUERY_KEY, "group:gc-1", 200, "user-alice"],
      { items: sampleMessages }
    )
    applyGroupChatRealtimeEvent(
      {
        type: "group.stream.delta",
        topic: "thread:user-alice\x00group:gc-1",
        eventID: "10",
        id: "",
        clientMessageID: "",
        threadID: "group:gc-1",
        agentID: "group:gc-1",
        streamID: "anon-stream-1",
        content: "Streaming...",
      } as never,
      queryClient
    )
    flush()
    expect(groupChatStreamsFor("group:gc-1")).toHaveLength(1)

    const durableMsg: GroupChatMessage = {
      ...sampleMessages[1]!,
      id: "m-anon-done",
      content: "Streaming... done!",
      createdAt: "2026-11-29T12:03:00Z",
    }
    applyGroupChatRealtimeEvent(
      {
        type: "group.message",
        topic: "thread:user-alice\x00group:gc-1",
        eventID: "11",
        id: "m-anon-done",
        clientMessageID: "",
        threadID: "group:gc-1",
        agentID: "group:gc-1",
        data: durableMsg,
      } as never,
      queryClient
    )
    flush()
    expect(groupChatStreamsFor("group:gc-1")).toHaveLength(0)
  })

  describe("a durable agent message without streamID", () => {
    const writerDelta = (streamID: string, content: string) =>
      ({
        type: "group.stream.delta",
        topic: "thread:user-alice\x00group:gc-1",
        eventID: streamID,
        id: "",
        clientMessageID: "",
        threadID: "group:gc-1",
        agentID: "group:gc-1",
        chatAgentID: "ag-writer",
        agentTitle: "Writer",
        streamID,
        content,
      }) as never
    const writerMessage = (content: string) =>
      ({
        type: "group.message",
        topic: "thread:user-alice\x00group:gc-1",
        eventID: "msg",
        id: "m-writer-done",
        clientMessageID: "",
        threadID: "group:gc-1",
        agentID: "group:gc-1",
        data: { ...sampleMessages[2]!, id: "m-writer-done", content },
      }) as never
    const openStreams = () =>
      groupChatStreamsFor("group:gc-1")
        .map((stream) => stream.streamId)
        .sort()

    it("clears only the agent's stream whose text it is", () => {
      const queryClient = new QueryClient()
      applyGroupChatRealtimeEvent(
        writerDelta("turn-a", "First draft."),
        queryClient
      )
      applyGroupChatRealtimeEvent(writerDelta("turn-b", "Second"), queryClient)
      flush()
      expect(openStreams()).toEqual(["turn-a", "turn-b"])

      applyGroupChatRealtimeEvent(writerMessage(" First draft. "), queryClient)
      flush()
      expect(openStreams()).toEqual(["turn-b"])
    })

    it("clears a lone stream with other text, but never guesses between two", () => {
      const queryClient = new QueryClient()
      applyGroupChatRealtimeEvent(writerDelta("turn-a", "Older"), queryClient)
      applyGroupChatRealtimeEvent(writerDelta("turn-b", "Newer"), queryClient)
      flush()

      applyGroupChatRealtimeEvent(writerMessage("Edited answer"), queryClient)
      flush()
      expect(openStreams()).toEqual(["turn-a", "turn-b"])

      // The server's done event names the stream that finished.
      applyGroupChatRealtimeEvent(
        {
          ...(writerDelta("turn-a", "") as object),
          type: "group.stream.done",
        } as never,
        queryClient
      )
      flush()
      expect(openStreams()).toEqual(["turn-b"])

      applyGroupChatRealtimeEvent(writerMessage("Another answer"), queryClient)
      flush()
      expect(openStreams()).toEqual([])
    })

    it("clears a stream that started in the same socket drain", () => {
      const queryClient = new QueryClient()
      // Replay can deliver a whole turn before Solid commits any of it.
      applyGroupChatRealtimeEvent(
        writerDelta("turn-a", "Replayed"),
        queryClient
      )
      applyGroupChatRealtimeEvent(writerMessage("Replayed"), queryClient)
      applyGroupChatRealtimeEvent(
        writerDelta("turn-b", "Also replayed"),
        queryClient
      )
      applyGroupChatRealtimeEvent(
        {
          ...(writerMessage("Also replayed") as object),
          streamID: "turn-b",
        } as never,
        queryClient
      )
      flush()
      expect(openStreams()).toEqual([])
    })

    it("leaves other agents' streams alone", () => {
      const queryClient = new QueryClient()
      applyGroupChatRealtimeEvent(writerDelta("turn-a", "Writing"), queryClient)
      applyGroupChatRealtimeEvent(
        {
          ...(writerDelta("turn-r", "Researching") as object),
          chatAgentID: "ag-researcher",
          agentTitle: "Researcher",
        } as never,
        queryClient
      )
      flush()

      applyGroupChatRealtimeEvent(writerMessage("Researching"), queryClient)
      flush()
      expect(openStreams()).toEqual(["turn-r"])
    })
  })
})
