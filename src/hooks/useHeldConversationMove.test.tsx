import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cancelQueuedConversationMove,
  queuedConversationMove,
} from "@/lib/queuedConversationMove"
import type { Memory } from "@/types/memory"
import { useHeldConversationMove } from "./useHeldConversationMove"

const mocks = vi.hoisted(() => ({
  move: vi.fn(),
  openThread: vi.fn(),
  // The open chat, shared by the feed and the move hook as in the app.
  activeThreadId: (() => "thread-trip") as () => string | null,
}))

vi.mock("@/api/conversationMove", () => ({
  moveConversationToNewChat: mocks.move,
  moveConversationBack: vi.fn(),
}))
vi.mock("@/api/threadTitles", () => ({
  generateThreadTitle: vi.fn().mockResolvedValue({}),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openMainAgent: vi.fn(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId(),
    sessions: () => [{ id: "thread-trip", agentId: "main" }],
    sidebarAgents: () => [],
    registerThreadMetadata: vi.fn(),
    forgetThread: vi.fn(),
    applyThreadTitle: vi.fn(),
  }),
}))
vi.mock("@/hooks/useThreadTitlePending", () => ({
  markThreadTitlePending: vi.fn(),
  resolveThreadTitlePending: vi.fn(),
}))

const pair = (id: string, minute: number, start = false): Memory => ({
  id,
  input: [{ type: "text", content: `${id} prompt` }],
  output: [{ type: "text", content: `${id} reply` }],
  timestamp: new Date(Date.UTC(2026, 8, 30, 12, minute)),
  ...(start ? { metadata: { conversationStart: "home" } } : {}),
})

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const moved = (id: string) => ({
  ok: { thread: { id, agentId: "main", title: "New Thread" }, movedPairs: 2 },
})

const mount = (
  streaming = () => false,
  feedMessages?: () => Memory[],
  refetch: () => void = vi.fn()
) => {
  const [threadId, setThreadId] = createSignal<string | null>("thread-trip")
  mocks.activeThreadId = threadId
  mocks.openThread.mockImplementation((id: string) => setThreadId(id))
  const messages = [
    pair("trip-1", 0),
    pair("weather-1", 10, true),
    pair("weather-2", 11),
    pair("hotel-1", 20, true),
    pair("hotel-2", 21),
  ]
  let api!: ReturnType<typeof useHeldConversationMove>
  const Harness = () => {
    api = useHeldConversationMove({
      messages: feedMessages ?? (() => messages),
      streaming,
      uid: () => "user-1",
      kgID: () => "",
      threadId,
      refetch,
    })
    return null
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  return { api, setThreadId }
}

beforeEach(() => {
  vi.clearAllMocks()
  cancelQueuedConversationMove()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("useHeldConversationMove", () => {
  it("carries out a move held behind one in flight, from the chat it was asked in", async () => {
    const first = deferred<ReturnType<typeof moved>>()
    mocks.move
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(moved("thread-hotel"))
    const { api } = mount()

    api.moveConversationFrom("weather-1")
    flush()
    expect(api.moveConversation.movingPairId()).toBe("weather-1")
    // A second conversation in the same chat, while the first is moving.
    api.moveConversationFrom("hotel-1")
    flush()
    expect(queuedConversationMove()).toMatchObject({
      scope: "user-1::thread-trip",
      threadId: "thread-trip",
      pairId: "hotel-1",
    })

    first.resolve(moved("thread-weather"))

    // The first move must not take the reader out of the chat the second one
    // is held in: that would drop it, and the second would then be made from
    // the wrong chat.
    await waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2))
    flush()
    expect(mocks.move).toHaveBeenLastCalledWith(
      "main",
      "thread-trip",
      "hotel-1",
      ""
    )
    await waitFor(() =>
      expect(mocks.openThread).toHaveBeenCalledWith("thread-hotel")
    )
    flush()
    expect(mocks.openThread).not.toHaveBeenCalledWith("thread-weather")
    flush()
    expect(queuedConversationMove()).toBeNull()
  })

  it("does not hold a second request for the conversation already moving", () => {
    const first = deferred<ReturnType<typeof moved>>()
    mocks.move.mockReturnValueOnce(first.promise)
    const { api } = mount()

    api.moveConversationFrom("weather-1")
    api.moveConversationFrom("weather-1")

    flush()
    expect(queuedConversationMove()).toBeNull()
    flush()
    expect(mocks.move).toHaveBeenCalledOnce()
  })

  it("tells the reader when the chat changes under a held move", () => {
    const { api, setThreadId } = mount(() => true)

    api.moveConversationFrom("hotel-1")
    flush()
    expect(queuedConversationMove()?.pairId).toBe("hotel-1")

    setThreadId("thread-elsewhere")

    flush()
    expect(queuedConversationMove()).toBeNull()
    flush()
    expect(toast.info).toHaveBeenCalledWith(
      "That conversation wasn't moved because the chat changed. You can still move it from its divider."
    )
    flush()
    expect(mocks.move).not.toHaveBeenCalled()
  })

  it("gives up, and says so, when the conversation it names never turns up", () => {
    vi.useFakeTimers()
    const [streaming, setStreaming] = createSignal(true)
    const { api } = mount(streaming)

    // Asked for while a reply was being written; by the time it finished the
    // pair it names is no longer in the feed.
    api.moveConversationFrom("gone-1")
    flush()
    expect(queuedConversationMove()?.pairId).toBe("gone-1")
    setStreaming(false)
    flush()

    vi.advanceTimersByTime(12_000)

    flush()
    expect(queuedConversationMove()).toBeNull()
    flush()
    expect(toast.info).toHaveBeenCalledWith(
      "Couldn't move that conversation yet. Try again from its divider."
    )
    flush()
    expect(mocks.move).not.toHaveBeenCalled()
  })

  it("still gives up on time when the feed keeps updating", () => {
    vi.useFakeTimers()
    const [streaming, setStreaming] = createSignal(true)
    const [messages, setMessages] = createSignal<Memory[]>([pair("trip-1", 0)])
    const { api } = mount(streaming, messages)

    api.moveConversationFrom("gone-1")
    setStreaming(false)
    flush()
    // The feed changes every few seconds, each time without the conversation.
    for (let tick = 1; tick <= 5; tick++) {
      vi.advanceTimersByTime(3_000)
      setMessages([pair("trip-1", 0), pair(`other-${tick}`, tick)])
    }

    flush()
    expect(queuedConversationMove()).toBeNull()
    flush()
    expect(toast.info).toHaveBeenCalledWith(
      "Couldn't move that conversation yet. Try again from its divider."
    )
  })

  it("takes a held request back on a second press, by either of its ids", () => {
    const [streaming] = createSignal(true)
    const { api } = mount(streaming)

    api.moveConversationFrom("weather-1")
    flush()
    expect(queuedConversationMove()?.pairId).toBe("weather-1")
    api.moveConversationFrom("weather-1")

    flush()
    expect(queuedConversationMove()).toBeNull()
  })
})
