/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ConversationProvider,
  resolveVisibleMessagePages,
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
  vi.useRealTimers()
})

describe("remote stream ingestion", () => {
  it("opens a live slot on start, appends deltas, and clears on terminal", async () => {
    const get = renderProvider()

    // start → a slot exists and renders through streamingAssistant()
    get().startRemoteStream("main", "Queued question")
    expect(get().streamingAssistant()).not.toBeNull()
    expect(get().streamingAssistant()!.pendingMessageId).toMatch(/^remote-/)
    expect(get().isSessionStreaming("main")).toBe(true)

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
    get().appendRemoteStream("main", " wor")
    const usage = {
      pairID: "pair-1",
      model: "openai/gpt-4.1-nano",
      agentTurns: 1,
      inputTokens: 17,
      outputTokens: 4,
      costCredits: 23,
      billed: true,
      costAvailable: true,
    }
    get().setRemoteTokenUsage("main", usage)
    // A replayed frame replaces the existing part instead of duplicating it.
    get().setRemoteTokenUsage("main", { ...usage, costCredits: 24 })
    // A late delta that completes a word still belongs to the response body,
    // before terminal usage, rather than becoming a second Markdown block.
    get().appendRemoteStream("main", "ld!")
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "seed_memories", content: JSON.stringify(seedMemories) },
      { type: "reasoning", content: "Thinking aloud", isStreaming: false },
      { type: "text", content: "Hello world!" },
      {
        type: "token_usage",
        content: JSON.stringify({ ...usage, costCredits: 24 }),
      },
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

  it("does not append to a session with no live slot", () => {
    const get = renderProvider()
    get().appendRemoteStream("main", "orphan")
    expect(get().streamingAssistant()).toBeNull()
  })
})

describe("Android moderation reveal", () => {
  it("keeps terminal token usage after text that is still being revealed", () => {
    vi.useFakeTimers()
    const get = renderProvider()
    const response =
      "Hey Nick — good to hear from you again. Want another story tonight?"
    const usage = {
      pairID: "pair-1",
      model: "openai/gpt-4.1-nano",
      agentTurns: 1,
      inputTokens: 17,
      outputTokens: 14,
      costCredits: 23,
      billed: true,
      costAvailable: true,
    }

    get().addOptimisticMessage(
      [{ type: "text", content: "Just checking in" }],
      "main"
    )
    get().addPendingModerationResponse(response)
    get().approvePendingModerationResponse(response)

    // Let the first moderation-safe chunk render, then deliver the terminal
    // usage event while the rest of the response is still queued for reveal.
    vi.advanceTimersByTime(45)
    expect(get().streamingAssistant()!.output[0]?.content).not.toBe(response)
    get().setTokenUsage(usage)
    vi.advanceTimersByTime(1_000)

    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: response },
      { type: "token_usage", content: JSON.stringify(usage) },
    ])
  })
})

// #1779: on a first send into a cold conversation the query is still pending, so
// reading query.data would suspend and the visible-message selector historically
// returned [] — the empty-state then rendered over the just-sent message + reply.
// The selector must instead fall back to the query-cache snapshot while pending.
describe("resolveVisibleMessagePages (#1779 first-send visibility)", () => {
  const pair = {
    id: "pending-1",
    timestamp: new Date(),
    input: [{ type: "text" as const, content: "hello" }],
    output: [],
    score: 0,
    vector_distance: 0,
    depth: 0,
  }
  const pageWithPair = { items: [pair], nextCursor: "" }

  it("falls back to the cache snapshot while pending (optimistic pair stays visible)", () => {
    // Query pending → observer .data is off-limits (would suspend), so the caller
    // passes undefined for observerPages and the cached optimistic pair instead.
    const pages = resolveVisibleMessagePages(true, [pageWithPair], undefined)
    expect(pages).toEqual([pageWithPair])
    expect(pages.flatMap((p) => p.items)).toHaveLength(1)
  })

  it("stays empty while pending with no cached pair (genuine empty conversation)", () => {
    expect(resolveVisibleMessagePages(true, undefined, undefined)).toEqual([])
    expect(resolveVisibleMessagePages(true, [], undefined)).toEqual([])
  })

  it("uses the observer pages once the query has settled", () => {
    expect(
      resolveVisibleMessagePages(false, undefined, [pageWithPair])
    ).toEqual([pageWithPair])
    // Settled + empty → empty list, so the genuine empty-state still renders.
    expect(resolveVisibleMessagePages(false, undefined, [])).toEqual([])
  })
})

describe("first-send optimistic visibility (integration)", () => {
  it("shows the optimistic pair in messages() after a send into a cold feed", () => {
    // Cold feed: the fetch never resolves, so the conversation query starts out
    // loading/pending — the exact window where the empty-state used to win.
    fetchMock.mockReturnValue(new Promise(() => {}))
    const get = renderProvider()

    // Empty + no send in flight → empty list → empty-state renders. No regression.
    expect(get().messages()).toHaveLength(0)

    const pairId = get().addOptimisticMessage(
      [{ type: "text", content: "hello" }],
      "main"
    )

    // The just-sent message is now visible, so hasContent (messages().length > 0)
    // is satisfied and ChatFeed renders the list instead of the empty-state.
    const visible = get().messages()
    expect(visible.length).toBeGreaterThan(0)
    expect(visible.some((m) => m.id === pairId)).toBe(true)
    const sent = visible.find((m) => m.id === pairId)
    expect(sent?.input).toEqual([{ type: "text", content: "hello" }])
  })
})
