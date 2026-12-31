import { flush } from "solid-js"
import {
  InfiniteQueryObserver,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ConversationInfiniteData } from "@/lib/conversationCacheUpdates"
import type { Memory } from "@/types/memory"
import { useMoveConversation } from "./useMoveConversation"

const mocks = vi.hoisted(() => ({
  move: vi.fn(),
  moveBack: vi.fn(),
  title: vi.fn(),
  fetchSidebar: vi.fn(),
  notifyError: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  forgetThread: vi.fn(),
  registerThreadMetadata: vi.fn(),
  applyThreadTitle: vi.fn(),
  markPending: vi.fn(),
  resolvePending: vi.fn(),
  activeThreadId: "thread-trip" as string | null,
  kgID: "" as string | undefined,
  sessions: [{ id: "thread-trip", agentId: "main" }] as Array<{
    id: string
    agentId: string
  }>,
}))

vi.mock("@/api/conversationMove", () => ({
  moveConversationToNewChat: mocks.move,
  moveConversationBack: mocks.moveBack,
}))
vi.mock("@/api/threadTitles", () => ({ generateThreadTitle: mocks.title }))
vi.mock("@/lib/fetchDittoAPI", async (original) => ({
  ...(await original<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: mocks.fetchSidebar,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => mocks.sessions,
    sidebarAgents: () => [],
    registerThreadMetadata: mocks.registerThreadMetadata,
    forgetThread: mocks.forgetThread,
    applyThreadTitle: mocks.applyThreadTitle,
  }),
}))
vi.mock("@/hooks/useThreadTitlePending", () => ({
  markThreadTitlePending: mocks.markPending,
  resolveThreadTitlePending: mocks.resolvePending,
}))

const pair = (id: string, minute: number, start = false): Memory => ({
  id,
  timestamp: new Date(Date.UTC(2026, 8, 30, 12, minute)),
  ...(start ? { metadata: { conversationStart: "home" } } : {}),
})

const sourceKey = ["conversations", "user-1", "", "thread-trip"]
const newThread = { id: "thread-new", agentId: "main", title: "New Thread" }

let queryClient: QueryClient
const mount = () => {
  let api!: ReturnType<typeof useMoveConversation>
  const Harness = () => {
    api = useMoveConversation()
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  return api
}
const idsAt = (key: unknown[]) =>
  queryClient
    .getQueryData<ConversationInfiniteData>(key)
    ?.pages.flatMap((page) => page.items.map((item) => item.id))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.activeThreadId = "thread-trip"
  mocks.kgID = ""
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClient.setQueryData<ConversationInfiniteData>(sourceKey, {
    pages: [
      {
        items: [
          pair("weather-2", 11),
          pair("weather-1", 10, true),
          pair("trip-1", 0),
        ],
        nextCursor: "",
      },
    ],
    pageParams: [""],
  })
  mocks.move.mockResolvedValue({ ok: { thread: newThread, movedPairs: 2 } })
  mocks.title.mockResolvedValue({
    ok: { title: "Weather check", status: "renamed" },
  })
})

afterEach(cleanup)

describe("useMoveConversation", () => {
  it("re-reads only the first page of the agent list", async () => {
    const headRead = Promise.withResolvers<void>()
    const page = (ids: string[], agentNextCursor: string) => ({
      items: [],
      agents: ids.map((id) => ({ id, name: id })),
      agentNextCursor,
    })
    mocks.fetchSidebar.mockImplementation(async (url: () => string) => {
      headRead.resolve()
      expect(url()).not.toContain("agentCursor")
      return page(["agent-60", "agent-1"], "c1")
    })
    const directoryKey = ["sessions", "", "user-1", "agent-directory", ""]
    const laneKey = ["sessions", "", "user-1", "recent"]
    queryClient.setQueryData(laneKey, {})
    queryClient.setQueryData(directoryKey, {
      pages: [page(["agent-1", "agent-2"], "c1"), page(["agent-60"], "")],
      pageParams: ["", "c1"],
    })
    const pagesRead = vi.fn()
    const stop = new InfiniteQueryObserver(queryClient, {
      queryKey: directoryKey,
      queryFn: ({ pageParam }) => {
        pagesRead(pageParam)
        return page([], "")
      },
      initialPageParam: "",
      getNextPageParam: (last) => last.agentNextCursor || undefined,
      staleTime: Infinity,
    }).subscribe(() => {})

    await mount().move("weather-1", "what is the weather tomorrow")
    await headRead.promise
    const agents = () =>
      queryClient
        .getQueryData<{ pages: { agents: { id: string }[] }[] }>(directoryKey)
        ?.pages.map((entry) => entry.agents.map((agent) => agent.id))
    // The agent that moved up leaves the page it was on.
    await vi.waitFor(() =>
      expect(agents()).toEqual([["agent-60", "agent-1", "agent-2"], []])
    )
    stop()

    expect(pagesRead).not.toHaveBeenCalled()
    expect(mocks.fetchSidebar).toHaveBeenCalledTimes(1)
    expect(queryClient.getQueryState(laneKey)?.isInvalidated).toBe(true)
  })

  it("moves the conversation, shows it in the new chat at once, and opens it", async () => {
    const api = mount()

    await api.move("weather-1", "what is the weather tomorrow")

    flush()
    expect(mocks.move).toHaveBeenCalledExactlyOnceWith(
      "main",
      "thread-trip",
      "weather-1",
      ""
    )
    // The old chat keeps what came before; the new one holds the conversation.
    flush()
    expect(idsAt(sourceKey)).toEqual(["trip-1"])
    flush()
    expect(idsAt(["conversations", "user-1", "", "thread-new"])).toEqual([
      "weather-2",
      "weather-1",
    ])
    flush()
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(newThread)
    flush()
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("thread-new")
    // Named from the conversation's first message, like any new chat.
    flush()
    expect(mocks.markPending).toHaveBeenCalledWith(
      "thread-new",
      "what is the weather tomorrow"
    )
    await vi.waitFor(() =>
      expect(mocks.applyThreadTitle).toHaveBeenCalledWith(
        "thread-new",
        "Weather check"
      )
    )
    flush()
    expect(api.movingPairId()).toBeNull()
  })

  it("moves a held request from the chat it was asked in, not the open one", async () => {
    mocks.activeThreadId = "thread-elsewhere"
    const api = mount()

    await api.move("weather-1", "", { sourceThreadId: "thread-trip" })

    flush()
    expect(mocks.move).toHaveBeenCalledExactlyOnceWith(
      "main",
      "thread-trip",
      "weather-1",
      ""
    )
    flush()
    expect(idsAt(sourceKey)).toEqual(["trip-1"])
    // The reader is not in that chat, so nothing is opened for them.
    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("moves out of Main by its alias", async () => {
    mocks.activeThreadId = null
    const api = mount()

    await api.move("weather-1", "")

    flush()
    expect(mocks.move).toHaveBeenCalledExactlyOnceWith(
      "main",
      "main",
      "weather-1",
      ""
    )
    // No first message to name it from: the title is left to the backend.
    flush()
    expect(mocks.markPending).not.toHaveBeenCalled()
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("thread-new")
  })

  it("moves a thread from before agents existed under itself, not under Main", async () => {
    // Such a thread carries no agent id: it is its own agent.
    mocks.sessions = [{ id: "thread-trip", agentId: "" }]
    try {
      const api = mount()

      await api.move("weather-1", "")

      flush()
      expect(mocks.move).toHaveBeenCalledExactlyOnceWith(
        "thread-trip",
        "thread-trip",
        "weather-1",
        ""
      )
    } finally {
      mocks.sessions = [{ id: "thread-trip", agentId: "main" }]
    }
  })

  it("leaves everything as it was when the move is refused, and says why", async () => {
    const refusal = new Error("move_busy")
    mocks.move.mockResolvedValue({ err: refusal })
    const api = mount()

    await api.move("weather-1", "what is the weather tomorrow")

    flush()
    expect(idsAt(sourceKey)).toEqual(["weather-2", "weather-1", "trip-1"])
    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
    flush()
    expect(mocks.registerThreadMetadata).not.toHaveBeenCalled()
    flush()
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      refusal,
      expect.any(Function),
      expect.objectContaining({ operation: "Couldn't move the conversation" })
    )
    flush()
    expect(api.movingPairId()).toBeNull()
  })

  it("does not pull the reader into the new chat if they have gone elsewhere", async () => {
    let finish!: (value: unknown) => void
    mocks.move.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const api = mount()

    const pending = api.move("weather-1", "what is the weather tomorrow")
    flush()
    expect(api.movingPairId()).toBe("weather-1")
    mocks.activeThreadId = "thread-elsewhere"
    finish({ ok: { thread: newThread, movedPairs: 2 } })
    await pending

    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
    // The move itself still happened and the caches reflect it.
    flush()
    expect(idsAt(sourceKey)).toEqual(["trip-1"])
  })

  it("ignores a second move while one is in flight", async () => {
    let finish!: (value: unknown) => void
    mocks.move.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const api = mount()

    const first = api.move("weather-1", "")
    await api.move("weather-1", "")
    finish({ ok: { thread: newThread, movedPairs: 2 } })
    await first

    flush()
    expect(mocks.move).toHaveBeenCalledOnce()
  })
})

describe("useMoveConversation: moving as the reply finishes", () => {
  const busy = Object.assign(new Error("busy"), { code: "move_busy" })

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("waits out a turn the backend has not closed yet", async () => {
    mocks.move
      .mockResolvedValueOnce({ err: busy })
      .mockResolvedValueOnce({ err: busy })
      .mockResolvedValue({ ok: { thread: newThread, movedPairs: 2 } })
    const api = mount()

    const pending = api.move("weather-1", "what is the weather tomorrow", {
      afterReply: true,
    })
    await vi.runAllTimersAsync()
    await pending

    flush()
    expect(mocks.move).toHaveBeenCalledTimes(3)
    flush()
    expect(mocks.notifyError).not.toHaveBeenCalled()
    flush()
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("thread-new")
  })

  it("gives up and says why if the chat stays busy", async () => {
    mocks.move.mockResolvedValue({ err: busy })
    const api = mount()

    const pending = api.move("weather-1", "", { afterReply: true })
    await vi.runAllTimersAsync()
    await pending

    flush()
    expect(mocks.move).toHaveBeenCalledTimes(5)
    flush()
    expect(mocks.notifyError).toHaveBeenCalledOnce()
    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
    flush()
    expect(api.movingPairId()).toBeNull()
  })

  it("does not retry a move pressed in a settled chat", async () => {
    mocks.move.mockResolvedValue({ err: busy })
    const api = mount()

    await api.move("weather-1", "")

    flush()
    expect(mocks.move).toHaveBeenCalledOnce()
    flush()
    expect(mocks.notifyError).toHaveBeenCalledOnce()
  })
})

describe("useMoveConversation: moving back", () => {
  const movedKey = ["conversations", "user-1", "", "thread-weather"]

  beforeEach(() => {
    // The reader is in the chat the weather conversation was moved out into;
    // the trip chat it came from is cached without it.
    mocks.activeThreadId = "thread-weather"
    mocks.sessions = [
      { id: "thread-trip", agentId: "main" },
      { id: "thread-weather", agentId: "main" },
    ]
    queryClient.setQueryData<ConversationInfiniteData>(sourceKey, {
      pages: [
        { items: [pair("trip-2", 20), pair("trip-1", 0)], nextCursor: "" },
      ],
      pageParams: [""],
    })
    queryClient.setQueryData<ConversationInfiniteData>(movedKey, {
      pages: [
        {
          items: [pair("weather-2", 11), pair("weather-1", 10, true)],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })
    mocks.moveBack.mockResolvedValue({
      ok: { originThreadID: "thread-trip", movedPairs: 2 },
    })
  })

  afterEach(() => {
    mocks.sessions = [{ id: "thread-trip", agentId: "main" }]
  })

  it("returns the conversation to where it was, opens that chat, and drops the emptied one", async () => {
    const api = mount()

    await api.moveBack()

    flush()
    expect(mocks.moveBack).toHaveBeenCalledExactlyOnceWith(
      "main",
      "thread-weather",
      ""
    )
    // Back between the messages it was said between.
    flush()
    expect(idsAt(sourceKey)).toEqual([
      "trip-2",
      "weather-2",
      "weather-1",
      "trip-1",
    ])
    flush()
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("thread-trip")
    flush()
    expect(mocks.forgetThread).toHaveBeenCalledExactlyOnceWith("thread-weather")
    // The origin is opened before the emptied chat goes, so the reader never
    // falls through to Main on the way.
    flush()
    expect(mocks.openThread.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.forgetThread.mock.invocationCallOrder[0]!
    )
    flush()
    expect(api.movingBack()).toBe(false)
  })

  it("opens Main when that is where the conversation came from", async () => {
    mocks.moveBack.mockResolvedValue({
      ok: { originThreadID: "main", movedPairs: 2 },
    })
    const api = mount()

    await api.moveBack()

    flush()
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
    flush()
    expect(mocks.forgetThread).toHaveBeenCalledWith("thread-weather")
  })

  it("leaves everything as it was when moving back is refused, and says why", async () => {
    const refusal = new Error("move_origin_gone")
    mocks.moveBack.mockResolvedValue({ err: refusal })
    const api = mount()

    await api.moveBack()

    flush()
    expect(idsAt(sourceKey)).toEqual(["trip-2", "trip-1"])
    flush()
    expect(idsAt(movedKey)).toEqual(["weather-2", "weather-1"])
    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
    flush()
    expect(mocks.forgetThread).not.toHaveBeenCalled()
    flush()
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      refusal,
      expect.any(Function),
      expect.objectContaining({
        operation: "Couldn't move the conversation back",
      })
    )
    flush()
    expect(api.movingBack()).toBe(false)
  })

  it("does not pull the reader along if they have gone elsewhere", async () => {
    let finish!: (value: unknown) => void
    mocks.moveBack.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const api = mount()

    const pending = api.moveBack()
    flush()
    expect(api.movingBack()).toBe(true)
    // A second request, and a move out, are both ignored meanwhile.
    await api.moveBack()
    await api.move("weather-1", "")
    mocks.activeThreadId = "thread-elsewhere"
    finish({ ok: { originThreadID: "thread-trip", movedPairs: 2 } })
    await pending

    flush()
    expect(mocks.moveBack).toHaveBeenCalledOnce()
    flush()
    expect(mocks.move).not.toHaveBeenCalled()
    flush()
    expect(mocks.openThread).not.toHaveBeenCalled()
    // The move back itself still happened.
    flush()
    expect(mocks.forgetThread).toHaveBeenCalledWith("thread-weather")
  })

  it("does nothing from Main, which was never moved from anywhere", async () => {
    mocks.activeThreadId = null
    const api = mount()

    await api.moveBack()

    flush()
    expect(mocks.moveBack).not.toHaveBeenCalled()
  })
})
