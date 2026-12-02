import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { render } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent, ChatSocketStatus } from "@/api/chatSocket"
import { toolApprovalQueryKey } from "@/hooks/useToolApproval"
import {
  CHAT_CARD_UPDATED_EVENT,
  clearHydratedChatCardStates,
  genUICardKey,
  toolApprovalCardKey,
} from "@/lib/chatCardState"
import { clearGenUIAnswers, genUIAnswerFor } from "@/lib/genUIAnswers"
import { ChatSocketProvider } from "./ChatSocketContext"

const mocks = vi.hoisted(() => {
  let statusHandler: ((status: ChatSocketStatus) => void) | null = null
  let eventHandler: ((event: ChatSocketEvent) => void) | null = null
  const invalidateConversation = vi.fn()
  const hasActivePendingMessage = vi.fn(() => false)
  const fetchDittoAPI = vi.fn()
  return {
    setStatusHandler: (fn: (status: ChatSocketStatus) => void) => {
      statusHandler = fn
    },
    setEventHandler: (fn: (event: ChatSocketEvent) => void) => {
      eventHandler = fn
    },
    emitStatus: (s: ChatSocketStatus) => statusHandler?.(s),
    emitEvent: (e: ChatSocketEvent) => eventHandler?.(e),
    invalidateConversation,
    hasActivePendingMessage,
    fetchDittoAPI,
  }
})

vi.mock("@/api/chatSocket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chatSocket")>()
  return {
    ...actual,
    createChatSocketClient: () => ({
      onStatus: (fn: (s: ChatSocketStatus) => void) => {
        mocks.setStatusHandler(fn)
        return () => {}
      },
      onEvent: (fn: (e: ChatSocketEvent) => void) => {
        mocks.setEventHandler(fn)
        return () => {}
      },
      onCapabilities: () => () => {},
      connect: vi.fn(),
      subscribe: vi.fn(),
      setDesiredTopics: vi.fn(),
      close: vi.fn(),
    }),
    publishChatSocketCapabilities: vi.fn(),
    publishChatSocketConnected: vi.fn(),
    publishConnectorProjectionUpdated: vi.fn(),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-ws-1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "",
    ownerUid: "user-ws-1",
    ready: true,
  }),
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "main" }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    invalidateConversation: mocks.invalidateConversation,
    hasActivePendingMessage: mocks.hasActivePendingMessage,
    isLocalEcho: () => false,
    clearRemoteStream: vi.fn(),
  }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))

describe("ChatSocketContext card state mirroring and reconnect catch-up", () => {
  beforeEach(() => {
    mocks.invalidateConversation.mockReset()
    mocks.hasActivePendingMessage.mockReturnValue(false)
    mocks.fetchDittoAPI.mockReset()
    clearHydratedChatCardStates()
    clearGenUIAnswers()
  })

  it("updates card caches on chat.card.updated and catches up via conversation history on reconnect without per-card GETs", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={qc}>
        <ChatSocketProvider>
          <div>child</div>
        </ChatSocketProvider>
      </QueryClientProvider>
    ))

    // Initial open does NOT trigger redundant reconnect catch-up.
    mocks.emitStatus("open")
    expect(mocks.invalidateConversation).not.toHaveBeenCalled()

    // Live chat.card.updated mirrors approval and question card states.
    const approvalId = "99999999-9999-4999-8999-999999999999"
    mocks.emitEvent({
      type: CHAT_CARD_UPDATED_EVENT,
      topic: "thread:user-ws-1\x00main",
      eventID: "1",
      id: toolApprovalCardKey(approvalId),
      clientMessageID: "",
      messageID: "",
      streamID: "",
      graphID: "",
      threadID: "main",
      status: "applied",
      seq: 0,
      sequence: 0,
      agentID: "main",
      authorUID: "user-ws-1",
      agentTitle: "",
      role: "",
      content: "",
      error: "",
      code: "",
      retryable: false,
      createdAt: "",
      updatedAt: "",
      failedAt: "",
      data: {
        cardKey: toolApprovalCardKey(approvalId),
        kind: "tool_approval_proposal",
        cardId: approvalId,
        status: "applied",
        decidedByUid: "user-ws-1",
        toolApproval: {
          id: approvalId,
          status: "applied",
          toolName: "gmail_send",
          arguments: { to: "alice@example.com" },
        },
      },
    })

    expect(
      qc.getQueryData<{ status: string }>([
        ...toolApprovalQueryKey(approvalId),
        "user-ws-1",
      ])?.status
    ).toBe("applied")

    mocks.emitEvent({
      type: CHAT_CARD_UPDATED_EVENT,
      topic: "thread:user-ws-1\x00main",
      eventID: "2",
      id: genUICardKey("ui-reconnect-1"),
      clientMessageID: "",
      messageID: "",
      streamID: "",
      graphID: "",
      threadID: "main",
      status: "answered",
      seq: 0,
      sequence: 0,
      agentID: "main",
      authorUID: "user-ws-1",
      agentTitle: "",
      role: "",
      content: "",
      error: "",
      code: "",
      retryable: false,
      createdAt: "",
      updatedAt: "",
      failedAt: "",
      data: {
        cardKey: genUICardKey("ui-reconnect-1"),
        kind: "gen_ui",
        cardId: "ui-reconnect-1",
        status: "answered",
        answer: {
          uiId: "ui-reconnect-1",
          actionLabel: "Yes",
          response: "Proceed",
        },
      },
    })
    flush()
    expect(genUIAnswerFor("ui-reconnect-1")).toEqual({
      label: "Yes",
      response: "Proceed",
    })

    // Disconnect and reconnect -> catches up via conversation history endpoint, NOT per-card GETs.
    mocks.emitStatus("connecting")
    mocks.emitStatus("open")
    expect(mocks.invalidateConversation).toHaveBeenCalledTimes(1)
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("main", "")
    expect(mocks.fetchDittoAPI).not.toHaveBeenCalled()
  })
})
