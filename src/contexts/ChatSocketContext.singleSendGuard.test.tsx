import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  type ChatSocketStatus,
} from "@/api/chatSocket"
import { ChatSocketProvider } from "./ChatSocketContext"

const mocks = vi.hoisted(() => {
  let eventHandler: ((event: ChatSocketEvent) => void) | null = null
  const adoptSendingCommandMessage = vi.fn(() => true)
  const adoptQueuedTurnPair = vi.fn()
  const startRemoteStream = vi.fn()
  return {
    setEventHandler: (fn: (event: ChatSocketEvent) => void) => {
      eventHandler = fn
    },
    emitEvent: (event: ChatSocketEvent) => eventHandler?.(event),
    adoptSendingCommandMessage,
    adoptQueuedTurnPair,
    startRemoteStream,
  }
})

vi.mock("@/api/chatSocket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chatSocket")>()
  return {
    ...actual,
    createChatSocketClient: () => ({
      onStatus: (_fn: (s: ChatSocketStatus) => void) => () => {},
      onEvent: (fn: (e: ChatSocketEvent) => void) => {
        mocks.setEventHandler(fn)
        return () => {}
      },
      onCapabilities: () => () => {},
      connect: vi.fn(),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      close: vi.fn(),
    }),
    publishChatSocketCapabilities: vi.fn(),
    publishChatSocketConnected: vi.fn(),
    publishConnectorProjectionUpdated: vi.fn(),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-guard-1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "",
    ownerUid: "user-guard-1",
    ready: true,
  }),
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => "main",
    refreshSelectedThreadMetadata: vi.fn(async () => {}),
  }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    invalidateConversation: vi.fn(),
    invalidateAllConversations: vi.fn(),
    hasActivePendingMessage: () => false,
    isLocalEcho: () => false,
    clearRemoteStream: vi.fn(),
    adoptSendingCommandMessage: mocks.adoptSendingCommandMessage,
    adoptQueuedTurnPair: mocks.adoptQueuedTurnPair,
    startRemoteStream: mocks.startRemoteStream,
  }),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))

describe("ChatSocketProvider composer_single_send_guard stream.start adoption", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    mocks.adoptSendingCommandMessage.mockClear()
    mocks.adoptSendingCommandMessage.mockReturnValue(true)
    mocks.adoptQueuedTurnPair.mockClear()
    mocks.startRemoteStream.mockClear()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  })

  afterEach(() => {
    cleanup()
  })

  it("does not adopt sending rows when composer_single_send_guard is OFF by default", () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatSocketProvider>
          <div />
        </ChatSocketProvider>
      </QueryClientProvider>
    ))
    flush()

    mocks.emitEvent({
      type: "stream.start",
      topic: "thread:user-guard-1:main",
      graphID: "",
      threadID: "main",
      streamID: "stream-1",
      turnID: "turn-1",
      clientMessageID: "cmid-1",
      content: "Hello",
    } as ChatSocketEvent)

    expect(mocks.adoptSendingCommandMessage).not.toHaveBeenCalled()
    expect(mocks.startRemoteStream).toHaveBeenCalledWith(
      "main",
      "Hello",
      "",
      expect.objectContaining({ streamID: "stream-1", turnID: "turn-1" }),
      undefined,
      false
    )
  })

  it("adopts matching sending row on stream.start and marks localSend when composer_single_send_guard is ON", () => {
    queryClient.setQueryData(["features", "user-guard-1"], {
      features: { composer_single_send_guard: true },
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatSocketProvider>
          <div />
        </ChatSocketProvider>
      </QueryClientProvider>
    ))
    flush()

    mocks.emitEvent({
      type: "stream.start",
      topic: "thread:user-guard-1:main",
      graphID: "",
      threadID: "main",
      streamID: "stream-2",
      turnID: "turn-2",
      clientMessageID: "cmid-2",
      content: "Hello",
    } as ChatSocketEvent)

    expect(mocks.adoptSendingCommandMessage).toHaveBeenCalledWith(
      "main",
      "",
      "cmid-2",
      "turn-2"
    )
    expect(mocks.startRemoteStream).toHaveBeenCalledWith(
      "main",
      "Hello",
      "",
      expect.objectContaining({ streamID: "stream-2", turnID: "turn-2" }),
      undefined,
      true
    )
  })

  it("adopts completed resultPairID links from queue.messages.snapshot and invalidates chatQueue on resume.miss", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatSocketProvider>
          <div />
        </ChatSocketProvider>
      </QueryClientProvider>
    ))
    flush()

    mocks.emitEvent({
      type: "queue.messages.snapshot",
      topic: "thread:user-guard-1\x00eng-thread",
      graphID: "app_eng_owner",
      agentID: "eng-thread",
      data: {
        items: [
          {
            type: "message",
            id: "turn-bg-1",
            messageID: "turn-bg-1",
            status: "completed",
            metadata: { resultPairID: "pair-bg-1" },
          },
          {
            type: "message",
            id: "turn-bg-2",
            messageID: "turn-bg-2",
            status: "running",
          },
        ],
      },
    } as ChatSocketEvent)

    expect(mocks.adoptQueuedTurnPair).toHaveBeenCalledTimes(1)
    expect(mocks.adoptQueuedTurnPair).toHaveBeenCalledWith(
      "eng-thread",
      "app_eng_owner",
      "turn-bg-1",
      "pair-bg-1"
    )

    mocks.emitEvent({
      type: "resume.miss",
      graphID: "app_eng_owner",
      threadID: "eng-thread",
      streamID: "stream-bg-1",
      turnID: "turn-bg-1",
    } as ChatSocketEvent)

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["chatQueue", "app_eng_owner", "eng-thread"],
      exact: true,
    })
  })

  it("carries the Discord gateway's mark from the queue row to the live turn", () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatSocketProvider>
          <div />
        </ChatSocketProvider>
      </QueryClientProvider>
    ))
    flush()

    const deliver = (turnID: string, metadata: Record<string, unknown>) => {
      const turn = {
        graphID: "",
        agentID: "main",
        threadID: "main",
        messageID: turnID,
        messageOrigin: "mcp",
        content: "[Bittensor Subnet Discord · SN118 · #118]",
      }
      mocks.emitEvent({
        ...turn,
        type: "message",
        id: turnID,
        status: "running",
        metadata,
      } as ChatSocketEvent)
      // A backend that does not mark its stream frames.
      mocks.emitEvent({
        ...turn,
        type: "stream.start",
        streamID: `stream-${turnID}`,
        turnID,
      } as ChatSocketEvent)
      return mocks.startRemoteStream.mock.lastCall?.[3]
    }

    expect(deliver("turn-discord", { subnetDiscordWebhook: true })).toEqual(
      expect.objectContaining({
        turnID: "turn-discord",
        subnetDiscordWebhook: true,
      })
    )
    expect(
      deliver("turn-codex", { sentFrom: { surface: "mcp", client: "Codex" } })
    ).not.toHaveProperty("subnetDiscordWebhook")

    // A reconnect can replay a marked start with no queue row left to read.
    mocks.emitEvent(
      ChatSocketEventSchema.parse({
        type: "stream.start",
        graphID: "",
        agentID: "main",
        threadID: "main",
        streamID: "stream-replayed",
        turnID: "turn-replayed",
        messageOrigin: "mcp",
        metadata: { subnetDiscordWebhook: true },
        content: "[Bittensor Subnet Discord · SN118 · #118]",
      })
    )
    expect(mocks.startRemoteStream.mock.lastCall?.[3]).toEqual(
      expect.objectContaining({
        turnID: "turn-replayed",
        subnetDiscordWebhook: true,
      })
    )
  })
})
