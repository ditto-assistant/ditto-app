import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  type ChatSocketStatus,
  userTopic,
} from "@/api/chatSocket"
import {
  beginSharedAgentsLoading,
  confirmOwnThread,
  finishSharedAgentsLoading,
  forgetOwnThreads,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
} from "@/api/agentShares"
import { ChatSocketProvider } from "./ChatSocketContext"

const mocks = vi.hoisted(() => {
  let eventHandler: ((event: ChatSocketEvent) => void) | null = null
  return {
    setEventHandler: (fn: (event: ChatSocketEvent) => void) => {
      eventHandler = fn
    },
    emitEvent: (event: ChatSocketEvent) => eventHandler?.(event),
    openThread: "thread",
    requestThread: vi.fn(),
    fileErrorNotification: vi.fn(),
    retryFailedTurn: vi.fn(async () => {}),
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

const [user, setUser] = createSignal({ uid: "user-1" })
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user }) }))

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
    activeThreadId: () => mocks.openThread,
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
    settleUnstartedRemoteStream: vi.fn(),
  }),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryAfterDeletes: () => () => {},
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))

vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  requestThread: mocks.requestThread,
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  fileErrorNotification: mocks.fileErrorNotification,
}))

vi.mock("@/lib/retryFailedTurn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/retryFailedTurn")>()),
  retryFailedTurn: mocks.retryFailedTurn,
}))

describe("Try again on a failure notice that names no Space", () => {
  afterEach(() => {
    cleanup()
    setSharedAgentsRegistry([])
    finishSharedAgentsLoading()
    forgetOwnThreads()
    setUser({ uid: "user-1" })
    mocks.openThread = "thread"
    vi.clearAllMocks()
  })

  const tryAgain = async () => {
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ChatSocketProvider>
          <div />
        </ChatSocketProvider>
      </QueryClientProvider>
    ))
    flush()
    mocks.emitEvent(
      ChatSocketEventSchema.parse({
        type: "message",
        topic: userTopic("user-1"),
        id: "msg-1",
        messageID: "msg-1",
        agentID: "thread",
        status: "failed",
        authorUID: "user-1",
        code: "generation_failed",
        retryable: true,
        failedAt: new Date().toISOString(),
      })
    )
    await waitFor(() =>
      expect(mocks.fileErrorNotification).toHaveBeenCalledOnce()
    )
    const [, notice] = mocks.fileErrorNotification.mock.calls[0] as [
      unknown,
      { runtime: { actions: { retry: () => Promise<void | false> } } },
    ]
    const release = beginSharedAgentsLoading()
    const result = notice.runtime.actions.retry()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(mocks.retryFailedTurn).not.toHaveBeenCalled()
    return { release, result, retry: notice.runtime.actions.retry }
  }

  const shareIt = () =>
    setSharedAgentsRegistry([
      SharedAgentSummarySchema.parse({
        id: "agent",
        ownerUid: "owner",
        name: "Trip planner",
        mainThreadId: "thread",
        shareId: "share",
        ownerAccountAnswers: true,
      }),
    ])

  it("keeps the notice and sends nothing when the note comes up", async () => {
    const { release, result } = await tryAgain()
    shareIt()
    release()
    await expect(result).resolves.toBe(false)
    expect(mocks.retryFailedTurn).not.toHaveBeenCalled()
    expect(mocks.requestThread).not.toHaveBeenCalled()
  })

  it("opens the chat instead when it isn't the open one", async () => {
    mocks.openThread = "main"
    const { release, result, retry } = await tryAgain()
    shareIt()
    release()
    await expect(result).resolves.toBe(false)
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "thread",
    })
    // The same while the note still isn't on the screen.
    await expect(retry()).resolves.toBe(false)
    expect(mocks.retryFailedTurn).not.toHaveBeenCalled()
    // In the chat, below the note, it goes out.
    mocks.openThread = "thread"
    await retry()
    expect(mocks.retryFailedTurn).toHaveBeenCalledOnce()
  })

  it("retries an own chat as soon as it is known to be one", async () => {
    mocks.openThread = "main"
    await tryAgain()
    confirmOwnThread("thread")
    await waitFor(() => expect(mocks.retryFailedTurn).toHaveBeenCalledOnce())
  })

  it("sends nothing from the account signed in meanwhile", async () => {
    const { release, result } = await tryAgain()
    setUser({ uid: "user-2" })
    flush()
    release()
    await expect(result).resolves.toBe(false)
    expect(mocks.retryFailedTurn).not.toHaveBeenCalled()
  })
})
