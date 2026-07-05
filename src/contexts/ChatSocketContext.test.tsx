import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { ChatSocketProvider } from "./ChatSocketContext"

// A controllable fake ChatSocketClient + the collaborating hooks, so we can
// exercise the provider's two Round-2 behaviors in isolation: the transient-null
// active-thread guard (Phase 3) and the coalesced + scroll-anchored terminal
// refetch (Phase 4). Everything pure (the chatSocketBridge planners, topic
// helpers) stays REAL.
const mocks = vi.hoisted(() => {
  const subscribeCalls: string[] = []
  let eventListener: ((event: ChatSocketEvent) => void) | null = null
  const fakeClient = {
    connect: vi.fn(),
    close: vi.fn(),
    status: () => "open" as const,
    onStatus: (cb: (status: "open") => void) => {
      cb("open")
      return () => {}
    },
    onEvent: (cb: (event: ChatSocketEvent) => void) => {
      eventListener = cb
      return () => {}
    },
    subscribe: vi.fn((topic: string) => {
      subscribeCalls.push(topic)
    }),
    unsubscribe: vi.fn(),
    subscribedTopics: () => [],
    lastEventID: () => "",
    enqueue: () => true,
    claim: () => true,
    update: () => true,
    sendStatus: () => true,
    steer: () => true,
  }
  return {
    subscribeCalls,
    fakeClient,
    emit: (event: Partial<ChatSocketEvent>) =>
      eventListener?.(event as ChatSocketEvent),
    createChatSocketClient: vi.fn(() => fakeClient),
    // useConversationHistory surface the provider calls.
    invalidateConversation: vi.fn(),
    clearRemoteStream: vi.fn(),
    ingestRemoteStreamEvent: vi.fn(),
    hasActivePendingMessage: vi.fn(() => false),
    // chat-scroll capture/restore.
    captureChatScrollState: vi.fn(() => ({ tag: "snapshot" })),
    restoreReaderScrollAfterLayout: vi.fn(),
    // useThreads.activeThreadId — swapped per test to a real Solid signal.
    activeThreadId: (() => null) as () => string | null,
  }
})

vi.mock("@/api/chatSocket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chatSocket")>()
  return {
    ...actual,
    createChatSocketClient: () => mocks.createChatSocketClient(),
    publishChatSocketConnected: vi.fn(),
  }
})

vi.mock("@/api/LLM", () => ({
  streamFrameToStreamEvent: vi.fn((event: unknown) => event),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => mocks.activeThreadId() }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    invalidateConversation: mocks.invalidateConversation,
    clearRemoteStream: mocks.clearRemoteStream,
    ingestRemoteStreamEvent: mocks.ingestRemoteStreamEvent,
    hasActivePendingMessage: mocks.hasActivePendingMessage,
  }),
}))

vi.mock("@/lib/chat-scroll", () => ({
  captureChatScrollState: () => mocks.captureChatScrollState(),
  restoreReaderScrollAfterLayout: () => mocks.restoreReaderScrollAfterLayout(),
}))

vi.mock("@tanstack/solid-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-query")>()
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: vi.fn(),
      setQueryData: vi.fn(),
    }),
  }
})

vi.mock("sonner-solid", () => ({ toast: { error: vi.fn() } }))

function mountProvider() {
  render(() => (
    <ChatSocketProvider>
      <div />
    </ChatSocketProvider>
  ))
}

const tick = () => Promise.resolve()

beforeEach(() => {
  vi.useFakeTimers()
  mocks.subscribeCalls.length = 0
  mocks.fakeClient.subscribe.mockClear()
  mocks.invalidateConversation.mockClear()
  mocks.clearRemoteStream.mockClear()
  mocks.captureChatScrollState.mockClear()
  mocks.restoreReaderScrollAfterLayout.mockClear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("ChatSocketProvider active-thread subscription", () => {
  it("ignores a transient-null activeThreadId — a background refetch flip never re-subscribes the 'main' fallback topic", async () => {
    const [threadId, setThreadId] = createSignal<string | null>("t1")
    mocks.activeThreadId = threadId

    mountProvider()
    await tick()

    // Mount subscribes the two session-wide topics + the active thread's topic.
    expect(mocks.subscribeCalls).toContain("user:u1")
    expect(mocks.subscribeCalls).toContain("userstream:u1")
    expect(mocks.subscribeCalls).toContain("thread:u1\x00t1")
    const afterMount = mocks.subscribeCalls.length

    // A background ["sessions"] refetch momentarily flips the active thread id to
    // null, then it resettles on the real thread. The guard must swallow BOTH
    // transitions — no re-subscribe, and crucially never the "main" fallback.
    setThreadId(null)
    await tick()
    setThreadId("t1")
    await tick()

    expect(mocks.subscribeCalls).not.toContain("thread:u1\x00main")
    expect(mocks.subscribeCalls.length).toBe(afterMount)
  })

  it("still switches to a genuinely different thread", async () => {
    const [threadId, setThreadId] = createSignal<string | null>("t1")
    mocks.activeThreadId = threadId

    mountProvider()
    await tick()
    expect(mocks.subscribeCalls).toContain("thread:u1\x00t1")

    setThreadId("t2")
    await tick()
    expect(mocks.subscribeCalls).toContain("thread:u1\x00t2")
  })
})

describe("ChatSocketProvider terminal feed refetch", () => {
  it("coalesces a burst of terminal frames into ONE scroll-anchored refetch", async () => {
    mocks.activeThreadId = () => "t1"
    mountProvider()
    await tick()

    // Two queued turns finish back-to-back on the same session.
    mocks.emit({ type: "stream.done", threadID: "t1" })
    mocks.emit({ type: "stream.done", threadID: "t1" })

    // The live slot is cleared immediately per terminal, but the durable-pair
    // refetch is DEBOUNCED — nothing yet.
    expect(mocks.clearRemoteStream).toHaveBeenCalledWith("t1")
    expect(mocks.invalidateConversation).not.toHaveBeenCalled()

    // After the debounce window: exactly ONE refetch for the session, wrapped in
    // the chat-scroll capture/restore (scroll-anchored).
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.invalidateConversation).toHaveBeenCalledTimes(1)
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("t1")
    expect(mocks.captureChatScrollState).toHaveBeenCalled()
    expect(mocks.restoreReaderScrollAfterLayout).toHaveBeenCalled()
  })
})
