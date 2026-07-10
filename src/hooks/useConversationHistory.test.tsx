/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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

vi.mock("@/api/LLM", () => ({
  cancelPrompt: vi.fn(),
}))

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
    get().startRemoteStream("main", "Queued question")
    expect(get().streamingAssistant()).not.toBeNull()
    expect(get().streamingAssistant()!.pendingMessageId).toMatch(/^remote-/)
    expect(get().isSessionStreaming("main")).toBe(true)
    expect(get().isAnySessionStreaming()).toBe(true)

    // Retrieval context arrives before reasoning/content on queued WS turns.
    const seedMemories = {
      memories: [{ pairID: "memory-1", preview: "Relevant memory" }],
    }
    get().addRemoteSeedMemories("main", seedMemories)

    // Reasoning deltas render while the model thinks, then settle before text.
    get().appendRemoteReasoning("main", "Thinking")
    get().appendRemoteReasoning("main", " aloud")
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "seed_memories", content: JSON.stringify(seedMemories) },
      { type: "reasoning", content: "Thinking aloud", isStreaming: true },
    ])
    get().completeRemoteReasoning("main")

    // Content deltas append into a single text block (mirrors the local turn).
    get().appendRemoteStream("main", "Hello")
    get().appendRemoteStream("main", " world")
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "seed_memories", content: JSON.stringify(seedMemories) },
      { type: "reasoning", content: "Thinking aloud", isStreaming: false },
      { type: "text", content: "Hello world" },
    ])

    // The synthetic feed row renders the queued prompt immediately. An
    // unfinished queued turn is not in the durable conversation feed yet, so
    // waiting for a refetch leaves the user bubble blank until completion.
    const pendingId = get().streamingAssistant()!.pendingMessageId
    const syntheticRow = get()
      .messages()
      .find((m) => m.id === pendingId)
    expect(syntheticRow).toBeDefined()
    expect(syntheticRow!.input).toEqual([
      { type: "text", content: "Queued question" },
    ])

    // terminal → slot cleared, no lingering ghost assistant
    get().clearRemoteStream("main")
    expect(get().streamingAssistant()).toBeNull()
    expect(get().isSessionStreaming("main")).toBe(false)
    expect(get().isAnySessionStreaming()).toBe(false)
    expect(
      get()
        .messages()
        .some((m) => m.id === pendingId)
    ).toBe(false)
  })

  it("does not refetch the unfinished pair on start", () => {
    const spy = vi.spyOn(queryClient, "invalidateQueries")
    const get = renderProvider()
    spy.mockClear()

    get().startRemoteStream("main", "Queued question")
    expect(spy).not.toHaveBeenCalled()
  })

  it("preserves an existing remote slot when a later stream.start has no prompt text", () => {
    const get = renderProvider()

    get().startRemoteStream("main", "Queued question")
    const pendingId = get().streamingAssistant()!.pendingMessageId
    get().appendRemoteStream("main", "Hello")

    get().startRemoteStream("main", "")

    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingId)
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "Hello" },
    ])
    const syntheticRow = get()
      .messages()
      .find((m) => m.id === pendingId)
    expect(syntheticRow!.input).toEqual([
      { type: "text", content: "Queued question" },
    ])
  })

  it("does not append to a session with no live slot", () => {
    const get = renderProvider()
    get().appendRemoteStream("main", "orphan")
    expect(get().streamingAssistant()).toBeNull()
  })

  it("does not clear a local optimistic SSE slot via remote cleanup", () => {
    const get = renderProvider()

    const pendingId = get().addOptimisticMessage(
      [{ type: "text", content: "Local question" }],
      "main",
      "cm-local"
    )
    get().clearRemoteStream("main")

    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingId)
  })
})
