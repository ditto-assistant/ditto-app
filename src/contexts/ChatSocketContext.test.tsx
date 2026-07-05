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
    // Default to "miss" so a done-frame WITHOUT a pair id falls back to the
    // legacy rehydrate (clear + refetch); tests that exercise the happy path
    // override the return value per case.
    finalizeRemoteStream: vi.fn(() => "miss" as string),
    hasActivePendingMessage: vi.fn(() => false),
    // chat-scroll capture/restore.
    captureChatScrollState: vi.fn(() => ({ tag: "snapshot" })),
    restoreReaderScrollAfterLayout: vi.fn(),
    // useThreads.activeThreadId — swapped per test to a real Solid signal.
    activeThreadId: (() => null) as () => string | null,
    // useThreads.touchSession — in-place sessions-list reorder (no refetch).
    touchSession: vi.fn(),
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
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId(),
    touchSession: mocks.touchSession,
  }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    invalidateConversation: mocks.invalidateConversation,
    clearRemoteStream: mocks.clearRemoteStream,
    ingestRemoteStreamEvent: mocks.ingestRemoteStreamEvent,
    finalizeRemoteStream: mocks.finalizeRemoteStream,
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
  mocks.finalizeRemoteStream.mockClear()
  mocks.finalizeRemoteStream.mockReturnValue("miss")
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

describe("ChatSocketProvider terminal finalize-in-place", () => {
  it("finalizes IN PLACE on stream.done with a pair id — no clearRemoteStream, no refetch", async () => {
    mocks.activeThreadId = () => "t1"
    // A self-authored whole pair finalizes with nothing left to reconcile.
    mocks.finalizeRemoteStream.mockReturnValue("finalized")
    mountProvider()
    await tick()

    mocks.emit({ type: "stream.done", threadID: "t1", id: "pair-1" })

    // The streamed slot is converted to a durable row keyed by the pair id …
    expect(mocks.finalizeRemoteStream).toHaveBeenCalledWith("t1", "pair-1")
    // … and the finished bubble is NEVER removed (no clear) nor re-inserted by a
    // refetch (the reorder + remove→reappear flicker the fix eliminates).
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.clearRemoteStream).not.toHaveBeenCalled()
    expect(mocks.invalidateConversation).not.toHaveBeenCalled()
  })

  it("finalizes in place but reconciles a REMOTE turn's user input with a non-destructive scoped refetch", async () => {
    mocks.activeThreadId = () => "t1"
    // Assistant written in place keyed by pair id; user input isn't local.
    mocks.finalizeRemoteStream.mockReturnValue("finalized-partial")
    mountProvider()
    await tick()

    mocks.emit({ type: "stream.done", threadID: "t1", id: "pair-1" })

    // Never clears the finished bubble — the pairID row already exists, so the
    // reconcile refetch merges the server row IN PLACE (no gap, no reorder).
    expect(mocks.clearRemoteStream).not.toHaveBeenCalled()
    // The reconcile refetch is coalesced + scroll-anchored (like the miss path).
    expect(mocks.invalidateConversation).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.invalidateConversation).toHaveBeenCalledTimes(1)
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("t1")
    expect(mocks.captureChatScrollState).toHaveBeenCalled()
    expect(mocks.restoreReaderScrollAfterLayout).toHaveBeenCalled()
  })

  it("falls back to clear + refetch on a MISS (done frame with no pair id / content)", async () => {
    mocks.activeThreadId = () => "t1"
    mocks.finalizeRemoteStream.mockReturnValue("miss")
    mountProvider()
    await tick()

    mocks.emit({ type: "stream.done", threadID: "t1" })

    // Genuine miss → legacy rehydrate: clear the live slot, then refetch.
    expect(mocks.clearRemoteStream).toHaveBeenCalledWith("t1")
    expect(mocks.invalidateConversation).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("t1")
  })

  it("rehydrates (clear + refetch) on a FAILED terminal (stream.error)", async () => {
    mocks.activeThreadId = () => "t1"
    mountProvider()
    await tick()

    mocks.emit({ type: "stream.error", threadID: "t1" })

    expect(mocks.finalizeRemoteStream).not.toHaveBeenCalled()
    expect(mocks.clearRemoteStream).toHaveBeenCalledWith("t1")
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.invalidateConversation).toHaveBeenCalledWith("t1")
  })

  it("coalesces a burst of miss/error terminals into ONE scroll-anchored refetch", async () => {
    mocks.activeThreadId = () => "t1"
    mountProvider()
    await tick()

    // Two queued turns miss back-to-back on the same session.
    mocks.emit({ type: "stream.done", threadID: "t1" })
    mocks.emit({ type: "stream.done", threadID: "t1" })

    // Each clears its live slot immediately, but the durable-pair refetch is
    // DEBOUNCED — nothing yet.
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
