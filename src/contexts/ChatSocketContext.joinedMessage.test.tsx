import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { ChatSocketProvider } from "./ChatSocketContext"

const mocks = vi.hoisted(() => ({
  emit: (_event: unknown) => {},
  conversation: {
    invalidateConversation: vi.fn(),
    invalidateAllConversations: vi.fn(),
    hasActivePendingMessage: () => false,
    isLocalEcho: () => false,
    addRemoteUserMessage: vi.fn(),
    releaseJoinedMessage: vi.fn(),
    discardCommandMessage: vi.fn(),
    adoptQueuedTurnPair: vi.fn(),
    confirmRemoteStreamCompletion: vi.fn(),
  },
}))

vi.mock("@/api/chatSocket", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chatSocket")>()),
  createChatSocketClient: () => ({
    onStatus: () => () => {},
    onEvent: (fn: (event: unknown) => void) => {
      mocks.emit = fn
      return () => {}
    },
    onCapabilities: () => () => {},
    connect: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    close: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "",
    ownerUid: "user-1",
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
  useConversationHistory: () => mocks.conversation,
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryAfterDeletes: () => () => {},
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))

const row = (status: string, metadata: Record<string, unknown> = {}) =>
  mocks.emit({
    type: "message",
    topic: "user:user-1",
    id: "turn-2",
    messageID: "turn-2",
    clientMessageID: "cmid-2",
    agentID: "main",
    graphID: "",
    role: "user",
    status,
    content: "And B",
    metadata,
  } as unknown as ChatSocketEvent)

beforeEach(() => {
  vi.clearAllMocks()
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <ChatSocketProvider>
        <div />
      </ChatSocketProvider>
    </QueryClientProvider>
  ))
  flush()
})
afterEach(cleanup)

it("puts a message sent mid-reply into the reply it joined", () => {
  const { conversation } = mocks
  mocks.emit({
    type: "chat.user_message",
    topic: "thread:user-1\x00main",
    graphID: "",
    threadID: "main",
    streamID: "stream-1",
    turnID: "turn-1",
    data: { id: "turn-2", clientMessageID: "cmid-2", content: "And B" },
  })
  expect(conversation.addRemoteUserMessage).toHaveBeenLastCalledWith(
    "main",
    { id: "turn-2", clientMessageID: "cmid-2", content: "And B" },
    "",
    expect.objectContaining({ streamID: "stream-1", turnID: "turn-1" })
  )

  row("queued", { joinedTurnID: "turn-1" })
  expect(conversation.addRemoteUserMessage).toHaveBeenLastCalledWith(
    "main",
    { id: "turn-2", clientMessageID: "cmid-2", content: "And B" },
    "",
    { turnID: "turn-1" }
  )

  // The reply's pair belongs to the reply; this row just goes away.
  row("completed", { joinedTurnID: "turn-1", resultPairID: "pair-1" })
  expect(conversation.discardCommandMessage).toHaveBeenCalledWith(
    "main",
    "",
    "turn-2"
  )
  expect(conversation.adoptQueuedTurnPair).not.toHaveBeenCalled()
  expect(conversation.releaseJoinedMessage).not.toHaveBeenCalled()
})

it("gives a message its own turn back when the reply ended without it", () => {
  // The frame of the send itself may arrive late; it changes nothing.
  row("queued")
  expect(mocks.conversation.releaseJoinedMessage).not.toHaveBeenCalled()
  row("running")
  expect(mocks.conversation.releaseJoinedMessage).toHaveBeenCalledWith("turn-2")
})
