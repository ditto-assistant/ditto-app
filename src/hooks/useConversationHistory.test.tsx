/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  readPersistedStreamResume,
  STREAM_RESUME_STORAGE_KEY,
  writePersistedStreamResume,
} from "@/lib/streamResume"
import {
  ConversationProvider,
  useConversationHistory,
} from "./useConversationHistory"

// Keep module-scope firebase/network inert; the query feeds off the mock below.
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchMock,
  fetchDittoAPI: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("./useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => "main",
    touchSession: vi.fn(),
  }),
}))

// chat-scroll pokes the DOM for anchor capture/restore — no-op it in jsdom.
vi.mock("@/lib/chat-scroll", () => ({
  captureChatScrollState: () => null,
  restoreChatScrollState: vi.fn(),
  restoreReaderScrollAfterLayout: vi.fn(),
}))

vi.mock("@/lib/memoryEvents", () => ({
  onMemoryUpdated: () => () => {},
}))

// Keep the REAL applyStreamEvent / streamFrameToStreamEvent (pure render
// dispatch the remote-ingest path drives); only stub the networked cancelPrompt.
vi.mock("@/api/LLM", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/LLM")>()
  return {
    ...actual,
    cancelPrompt: vi.fn(),
  }
})

type ConversationContext = ReturnType<typeof useConversationHistory>

let queryClient: QueryClient

function renderProvider() {
  let ctx!: ConversationContext
  const Harness = () => {
    ctx = useConversationHistory()
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <ConversationProvider>
        <Harness />
      </ConversationProvider>
    </QueryClientProvider>
  ))
  return () => ctx
}

beforeEach(() => {
  sessionStorage.clear()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
})

afterEach(() => {
  cleanup()
})

describe("remote stream ingestion", () => {
  it("opens a live slot on start, appends deltas, and clears on terminal", async () => {
    const get = renderProvider()

    // start → a slot exists and renders through streamingAssistant()
    get().ingestRemoteStreamEvent("main", { type: "stream.start" })
    expect(get().streamingAssistant()).not.toBeNull()
    expect(get().streamingAssistant()!.pendingMessageId).toMatch(/^remote-/)
    expect(get().isSessionStreaming("main")).toBe(true)

    // content deltas append into a single text block (mirrors the local turn)
    get().ingestRemoteStreamEvent("main", {
      type: "chat.content",
      data: "Hello",
    })
    get().ingestRemoteStreamEvent("main", {
      type: "chat.content",
      data: " world",
    })
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "Hello world" },
    ])

    // The synthetic feed row for the slot carries EMPTY input, so MessageRow
    // renders no duplicate user bubble (the durable server row supplies it).
    const pendingId = get().streamingAssistant()!.pendingMessageId
    const syntheticRow = get()
      .messages()
      .find((m) => m.id === pendingId)
    expect(syntheticRow).toBeDefined()
    expect(syntheticRow!.input).toEqual([])

    // terminal → slot cleared, no lingering ghost assistant
    get().clearRemoteStream("main")
    expect(get().streamingAssistant()).toBeNull()
    expect(get().isSessionStreaming("main")).toBe(false)
    expect(
      get()
        .messages()
        .some((m) => m.id === pendingId)
    ).toBe(false)
  })

  it("does NOT refetch the feed on start — a mid-stream full-feed refetch is what reorders; the durable pair lands on the terminal rehydrate instead", () => {
    const spy = vi.spyOn(queryClient, "invalidateQueries")
    const get = renderProvider()
    spy.mockClear()

    get().ingestRemoteStreamEvent("main", { type: "stream.start" })
    expect(spy).not.toHaveBeenCalled()
  })

  it("lazily opens a slot when a delta arrives with no prior start", () => {
    const get = renderProvider()
    get().ingestRemoteStreamEvent("main", {
      type: "chat.content",
      data: "orphan",
    })
    expect(get().streamingAssistant()).not.toBeNull()
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "orphan" },
    ])
  })

  it("dedupes frames by (thread, streamID) seq — a redelivered seq is dropped", () => {
    const get = renderProvider()
    const meta = (seq: number) => ({ streamID: "s-1", seq })

    get().ingestRemoteStreamEvent("main", { type: "stream.start" }, meta(1))
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: "Hello" },
      meta(2)
    )
    // Duplicate of seq 2 (arrives again on the other topic / replay) → ignored.
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: "Hello" },
      meta(2)
    )
    // An out-of-order older frame (seq 1) → also ignored.
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: "dup-start" },
      meta(1)
    )
    // The next monotonic frame still applies.
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: " world" },
      meta(3)
    )
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "Hello world" },
    ])
  })

  it("tracks seq per streamID — a new turn's seq 1 is not blocked by the prior turn", () => {
    const get = renderProvider()
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: "first" },
      { streamID: "s-1", seq: 5 }
    )
    get().clearRemoteStream("main")
    // New turn, fresh streamID restarting at seq 1 — must NOT be deduped.
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: "second" },
      { streamID: "s-2", seq: 1 }
    )
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "second" },
    ])
  })
})

describe("resume cursors + refresh persistence (Wave 4)", () => {
  it("exposes in-flight cursors and drops them on the terminal frame", () => {
    const get = renderProvider()
    expect(get().inFlightStreamCursors()).toEqual([])

    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: "hi" },
      { streamID: "s-1", seq: 3 }
    )
    expect(get().inFlightStreamCursors()).toEqual([
      { threadID: "main", streamID: "s-1", lastSeq: 3 },
    ])

    // A later seq advances the cursor in place.
    get().ingestRemoteStreamEvent(
      "main",
      { type: "chat.content", data: " there" },
      { streamID: "s-1", seq: 4 }
    )
    expect(get().inFlightStreamCursors()).toEqual([
      { threadID: "main", streamID: "s-1", lastSeq: 4 },
    ])

    // Terminal → cursor gone (stream no longer in-flight).
    get().clearRemoteStream("main")
    expect(get().inFlightStreamCursors()).toEqual([])
  })

  it("ignores frames without ordering metadata (no cursor)", () => {
    const get = renderProvider()
    get().ingestRemoteStreamEvent("main", { type: "chat.content", data: "x" })
    expect(get().inFlightStreamCursors()).toEqual([])
  })

  it("persists the advancing cursor to sessionStorage (debounced)", () => {
    vi.useFakeTimers()
    try {
      const get = renderProvider()
      get().ingestRemoteStreamEvent(
        "main",
        { type: "chat.content", data: "hi" },
        { streamID: "s-1", seq: 5 }
      )
      // Debounced — nothing written synchronously.
      expect(sessionStorage.getItem(STREAM_RESUME_STORAGE_KEY)).toBeNull()

      vi.advanceTimersByTime(500)
      expect(readPersistedStreamResume()).toEqual([
        { threadID: "main", streamID: "s-1", lastSeq: 5 },
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it("clears the persisted marker on the terminal frame", () => {
    writePersistedStreamResume([
      { threadID: "main", streamID: "s-1", lastSeq: 5 },
    ])
    const get = renderProvider()
    // Seeded cursor is visible until the stream terminates.
    expect(get().inFlightStreamCursors()).toEqual([
      { threadID: "main", streamID: "s-1", lastSeq: 5 },
    ])

    get().clearRemoteStream("main")
    expect(get().inFlightStreamCursors()).toEqual([])
    // clearRemoteStream flushes the persist immediately → key removed.
    expect(readPersistedStreamResume()).toEqual([])
  })

  it("seeds cursors from persisted sessionStorage markers on cold load", () => {
    writePersistedStreamResume([
      { threadID: "main", streamID: "s-7", lastSeq: 8 },
    ])
    const get = renderProvider()
    expect(get().inFlightStreamCursors()).toEqual([
      { threadID: "main", streamID: "s-7", lastSeq: 8 },
    ])
  })

  it("does not seed from a poisoned/shape-mismatched blob", () => {
    sessionStorage.setItem(STREAM_RESUME_STORAGE_KEY, "{corrupt")
    const get = renderProvider()
    expect(get().inFlightStreamCursors()).toEqual([])
  })
})

describe("remote stream finalize-in-place (stream.done happy path)", () => {
  const conversationKey = ["conversations", "user-1", "", "main"]
  type Row = { id: string; input: unknown[]; output: unknown[] }
  const feedRows = (): Row[] => {
    const data = queryClient.getQueryData(conversationKey) as
      | { pages: { items: Row[] }[] }
      | undefined
    return data?.pages.flatMap((page) => page.items) ?? []
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it("converts the streamed slot into a durable row keyed by the pair id — no clear-gap, no refetch", async () => {
    const get = renderProvider()
    await settle() // let the initial fetch + once-per-open refresh land the [] base

    get().ingestRemoteStreamEvent("main", { type: "stream.start" })
    get().ingestRemoteStreamEvent("main", {
      type: "chat.content",
      data: "Answer",
    })

    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const result = get().finalizeRemoteStream("main", "pair-1")
    // Genuine remote turn (empty input) → caller reconciles the user row.
    expect(result).toBe("finalized-partial")

    // The live slot is gone (no ghost assistant) …
    expect(get().streamingAssistant()).toBeNull()
    // … but the streamed content is ALREADY a durable feed row (never removed —
    // this is the fix for the remove→reappear flicker).
    const durableRow = feedRows().find(
      (row) => (row.output as unknown[]).length > 0
    )
    expect(durableRow).toBeDefined()
    expect(durableRow!.output).toEqual([{ type: "text", content: "Answer" }])
    // finalizeRemoteStream itself triggers NO refetch on the happy path.
    expect(invalidateSpy).not.toHaveBeenCalled()

    // Phase 2 (RAF): the temp id is swapped to the durable pair id IN PLACE.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const finalRow = feedRows().find((row) => row.id === "pair-1")
    expect(finalRow).toBeDefined()
    expect(finalRow!.output).toEqual([{ type: "text", content: "Answer" }])
  })

  it("uses the pair id captured from pair.created when the done frame omits it", () => {
    const get = renderProvider()
    get().ingestRemoteStreamEvent("main", { type: "stream.start" })
    get().ingestRemoteStreamEvent("main", { type: "chat.content", data: "hi" })
    // pair.created carries the durable id mid-stream; the slot stashes it.
    get().ingestRemoteStreamEvent("main", {
      type: "pair.created",
      id: "pair-9",
    })

    // A done frame WITHOUT a pair id still finalizes in place via the captured id.
    expect(get().finalizeRemoteStream("main")).toBe("finalized-partial")
    expect(get().streamingAssistant()).toBeNull()
  })

  it("reports a MISS (no live slot, or no resolvable pair id) so the caller rehydrates", () => {
    const get = renderProvider()
    // No live slot at all.
    expect(get().finalizeRemoteStream("main", "pair-x")).toBe("miss")

    // A live slot but neither a frame pair id nor a captured one → miss, and the
    // slot is left INTACT for the caller's clear + refetch.
    get().ingestRemoteStreamEvent("main", { type: "stream.start" })
    get().ingestRemoteStreamEvent("main", { type: "chat.content", data: "x" })
    expect(get().finalizeRemoteStream("main")).toBe("miss")
    expect(get().streamingAssistant()).not.toBeNull()
  })
})
