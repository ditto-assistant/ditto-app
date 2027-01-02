import { peerMessageFixture } from "@/simulator/peerMessageFixture"
import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  Loading,
} from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ConversationProvider,
  resetPendingCommandMessagesForTesting,
  resolveVisibleMessagePages,
  useConversationHistory,
} from "./useConversationHistory"
import {
  pendingCommandMessages,
  pendingCommandScopeKey,
} from "@/lib/pendingCommandMessages"
import { buildChatTimeline } from "@/lib/chatTimeline"
import { messageRenderKey } from "@/lib/messageRenderKeys"
import { publishChatSocketConnected } from "@/api/chatSocket"
import { DittoHTTPError } from "@/types/errors"
import { resetPendingMessageDeletesForTesting } from "@/lib/pendingMessageDeletes"
import type { MemoryUpdatedEventDetail } from "@/lib/memoryEvents"
import {
  autoOpenBrowser,
  browserOpen,
  closeBrowser,
  rearmBrowserAutoOpen,
} from "@/hooks/useHomeScreen"
import {
  personalMainIsEmpty,
  setPersonalMainIsEmpty,
} from "@/hooks/usePendingAgentThread"

// Keep module-scope firebase/network inert; the query feeds off the mock below.
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchMock,
  fetchDittoAPI: vi.fn(),
}))

const authMocks = vi.hoisted(() => ({
  version: (() => 0) as () => number,
  user: (() => ({ uid: "user-1" })) as () => { uid: string } | null,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => authMocks.user(),
    accountScopedStateVersion: () => authMocks.version(),
  }),
}))

const graphMocks = vi.hoisted(() => ({ graph: (() => "") as () => string }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => graphMocks.graph(),
}))

type SelectedReadState = {
  sessionId: string
  readToken: string
  unread: boolean
  unreadMessages: number
} | null

let activeThreadIdAccessor: () => string | null = () => null
let selectedReadStateAccessor: () => SelectedReadState = () => null
let setSelectedReadState: (state: SelectedReadState) => void = () => undefined
const threadMocks = vi.hoisted(() => ({
  acknowledgeSelectedThreadRead: vi.fn(async () => {}),
  touchSession: vi.fn(),
}))

vi.mock("./useThreads", () => ({
  useThreads: () => ({
    activeThreadId: activeThreadIdAccessor,
    acknowledgeSelectedThreadRead: threadMocks.acknowledgeSelectedThreadRead,
    selectedReadState: selectedReadStateAccessor,
    touchSession: threadMocks.touchSession,
  }),
}))

const memoryEventMock = vi.hoisted(() => ({
  handler: undefined as
    | ((event: CustomEvent<MemoryUpdatedEventDetail>) => void)
    | undefined,
}))
vi.mock("@/lib/memoryEvents", () => ({
  onMemoryUpdated: (
    handler: (event: CustomEvent<MemoryUpdatedEventDetail>) => void
  ) => {
    memoryEventMock.handler = handler
    return () => {
      if (memoryEventMock.handler === handler)
        memoryEventMock.handler = undefined
    }
  },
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
  authMocks.version = () => 0
  graphMocks.graph = () => ""
  authMocks.user = () => ({ uid: "user-1" })
  resetPendingCommandMessagesForTesting()
  resetPendingMessageDeletesForTesting()
  localStorage.clear()
  activeThreadIdAccessor = () => null
  const [selectedReadState, setNextSelectedReadState] =
    createSignal<SelectedReadState>(null)
  selectedReadStateAccessor = selectedReadState
  setSelectedReadState = setNextSelectedReadState
  threadMocks.acknowledgeSelectedThreadRead.mockClear()
  threadMocks.touchSession.mockClear()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  memoryEventMock.handler = undefined
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("native connector private history", () => {
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    "keeps a retired known pair offline (native origin=%s, pair-created=%s)",
    async (nativeOrigin, pairCreated) => {
      activeThreadIdAccessor = () => connector
      fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const first = {
        streamID: "retired-first-stream",
        turnID: "retired-first-turn",
      }
      const second = {
        streamID: "newer-second-stream",
        turnID: "newer-second-turn",
      }
      get().startRemoteStream(connector, "First prompt", "", first)
      flush()
      get().appendRemoteStream(connector, "First completed answer", "", first)
      flush()
      get().setConnectorPrivateHistory(connector, !nativeOrigin)
      flush()
      await waitFor(() =>
        expect(
          queryClient.getQueryData(nativeOrigin ? key() : privateKey())
        ).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      get().startRemoteStream(connector, "Second prompt", "", second)
      flush()
      get().appendRemoteStream(connector, "Second live answer", "", second)
      flush()
      expect(
        get()
          .messages()
          .map((message) => message.id)
          .slice(0, 2)
      ).toEqual(["remote-newer-second-turn", "remote-retired-first-turn"])
      const prior = get()
        .messages()
        .find((message) => message.id === "remote-retired-first-turn")
      expect(prior?.input).toEqual([{ type: "text", content: "First prompt" }])
      expect(prior?.output).toEqual([
        { type: "text", content: "First completed answer" },
      ])
      let failRefresh!: (error: Error) => void
      fetchMock.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            failRefresh = reject
          })
      )
      if (pairCreated)
        get().setRemotePairID(connector, "confirmed-first-pair", "", first)
      flush()
      get().finishRemoteStream(
        connector,
        pairCreated ? "" : "confirmed-first-pair",
        "",
        first
      )
      flush()
      const receipt = () =>
        get()
          .messages()
          .find((message) => message.id === "confirmed-first-pair")
      expect(receipt()?.output).toEqual([
        { type: "text", content: "First completed answer" },
      ])
      expect(get().streamingAssistant()?.pendingMessageId).toBe(
        "remote-newer-second-turn"
      )
      await waitFor(() => expect(failRefresh).toBeTypeOf("function"))
      failRefresh(new Error("Synthetic offline retired refresh"))
      await waitFor(() => expect(get().isError()).toBe(true))
      expect(receipt()?.output).toEqual([
        { type: "text", content: "First completed answer" },
      ])
      expect(
        get()
          .messages()
          .filter((message) => message.id === "confirmed-first-pair")
      ).toHaveLength(1)
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-retired-first-turn")
      ).toBe(false)
      expect(get().streamingAssistant()?.pendingMessageId).toBe(
        "remote-newer-second-turn"
      )
      get().setConnectorPrivateHistory(connector, nativeOrigin)
      flush()
      expect(
        get()
          .messages()
          .filter((message) => message.id === "confirmed-first-pair")
      ).toHaveLength(1)
      expect(receipt()?.output).toEqual([
        { type: "text", content: "First completed answer" },
      ])
    }
  )

  it.each([false, true])(
    "keeps unknown-ID completion visible until its selected view hydrates (native origin=%s)",
    async (nativeOrigin) => {
      activeThreadIdAccessor = () => connector
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const identity = {
        streamID: "hydration-stream",
        turnID: "hydration-turn",
      }
      get().startRemoteStream(connector, "Question", "", identity)
      flush()
      get().appendRemoteStream(connector, "Known streamed answer", "", identity)
      flush()
      get().setConnectorPrivateHistory(connector, !nativeOrigin)
      flush()
      await waitFor(() =>
        expect(
          queryClient.getQueryData(nativeOrigin ? key() : privateKey())
        ).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      let resolveOwner!: (data: unknown) => void
      let rejectSelected!: (error: Error) => void
      fetchMock.mockImplementation((url) =>
        requestURL(url).searchParams.has("excludeConnectorBatches") ===
        nativeOrigin
          ? new Promise((resolve) => {
              resolveOwner = resolve
            })
          : new Promise((_resolve, reject) => {
              rejectSelected = reject
            })
      )
      get().confirmRemoteStreamCompletion(connector, "", identity)
      await waitFor(() => expect(resolveOwner).toBeTypeOf("function"))
      const canonical = {
        ...memory("actual-server-pair"),
        output: [{ type: "text", content: "Actual durable answer" }],
      }
      resolveOwner({ items: [canonical], nextCursor: "" })
      await waitFor(() => expect(rejectSelected).toBeTypeOf("function"))
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Known streamed answer" },
      ])
      rejectSelected(new Error("Synthetic selected view offline"))
      await waitFor(() => expect(get().isError()).toBe(true))
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Known streamed answer" },
      ])
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-hydration-turn")
      ).toBe(true)
      // No guessed ID or imported owner page is copied. The selected view must
      // receive the canonical body from its own independent authoritative read.
      const selected = nativeOrigin ? key() : privateKey()
      expect(
        queryClient
          .getQueryData<{ pages: { items: { id: string }[] }[] }>(selected)
          ?.pages.flatMap((page) => page.items)
          .some((message) => message.id === canonical.id)
      ).toBe(false)
      fetchMock.mockResolvedValue({ items: [canonical], nextCursor: "" })
      await queryClient.invalidateQueries({ queryKey: selected, exact: true })
      await waitFor(() => expect(get().streamingAssistant()).toBeNull())
      expect(
        get()
          .messages()
          .filter((message) => message.id === canonical.id)
      ).toHaveLength(1)
      expect(
        get()
          .messages()
          .find((message) => message.id === canonical.id)?.output
      ).toEqual(canonical.output)
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-hydration-turn")
      ).toBe(false)
    }
  )

  it.each([
    [false, "both"],
    [true, "both"],
    [false, "owner"],
    [true, "owner"],
    [false, "alternate"],
    [true, "alternate"],
  ] as const)(
    "preserves canonical REST output on a delayed retired receipt (native origin=%s, hydrated=%s)",
    async (nativeOrigin, hydrated) => {
      activeThreadIdAccessor = () => connector
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const first = { streamID: "delayed-A-stream", turnID: "delayed-A-turn" }
      const second = { streamID: "current-B-stream", turnID: "current-B-turn" }
      get().startRemoteStream(connector, "Question A", "", first)
      flush()
      get().appendRemoteStream(connector, "Beginning", "", first)
      flush()
      get().setConnectorPrivateHistory(connector, !nativeOrigin)
      flush()
      await waitFor(() =>
        expect(
          queryClient.getQueryData(nativeOrigin ? key() : privateKey())
        ).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      get().startRemoteStream(connector, "Question B", "", second)
      flush()
      get().appendRemoteStream(connector, "Current B progress", "", second)
      flush()
      // Late A frames no longer own B's live slot. REST has nevertheless saved
      // A's complete body before its delayed terminal frame reaches this client.
      get().appendRemoteStream(connector, " and complete answer", "", first)
      flush()
      const canonical = {
        ...memory("canonical-A"),
        input: [{ type: "text", content: "Question A" }],
        output: [{ type: "text", content: "Beginning and complete answer" }],
        metadata: { serverProof: "canonical-A" },
      }
      fetchMock.mockResolvedValue({
        items: [canonical],
        nextCursor: "own-view-cursor",
      })
      const owner = nativeOrigin ? privateKey() : key()
      const alternate = nativeOrigin ? key() : privateKey()
      const hydratedKeys =
        hydrated === "both"
          ? [owner, alternate]
          : [hydrated === "owner" ? owner : alternate]
      for (const queryKey of hydratedKeys) {
        await queryClient.refetchQueries({
          queryKey,
          exact: true,
          type: "all",
        })
        expect(
          queryClient
            .getQueryData<{
              pages: { items: { id: string; output: unknown }[] }[]
            }>(queryKey)
            ?.pages.flatMap((page) => page.items)
            .find((message) => message.id === canonical.id)?.output
        ).toEqual(canonical.output)
      }
      let failRefresh!: (error: Error) => void
      fetchMock.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            failRefresh = reject
          })
      )
      get().finishRemoteStream(connector, canonical.id, "", first)
      flush()
      const assertCanonical = () => {
        for (const queryKey of [owner, alternate]) {
          const rows =
            queryClient
              .getQueryData<{
                pages: {
                  items: { id: string; output: unknown; metadata?: unknown }[]
                }[]
              }>(queryKey)
              ?.pages.flatMap((page) => page.items) ?? []
          expect(
            rows.filter((message) => message.id === canonical.id)
          ).toHaveLength(1)
          expect(
            rows.find((message) => message.id === canonical.id)?.output
          ).toEqual(canonical.output)
          expect(
            rows.find((message) => message.id === canonical.id)?.metadata
          ).toEqual(canonical.metadata)
          expect(
            rows.some((message) => message.id === "remote-delayed-A-turn")
          ).toBe(false)
        }
        expect(get().streamingAssistant()?.pendingMessageId).toBe(
          "remote-current-B-turn"
        )
        expect(get().streamingAssistant()?.output).toEqual([
          { type: "text", content: "Current B progress" },
        ])
      }
      assertCanonical()
      await waitFor(() => expect(failRefresh).toBeTypeOf("function"))
      failRefresh(new Error("Synthetic refresh unavailable"))
      await waitFor(() => expect(get().isError()).toBe(true))
      assertCanonical()
    }
  )

  it.each([false, true])(
    "rejects a pre-completion alternate read as recovery proof (native origin=%s)",
    async (nativeOrigin) => {
      activeThreadIdAccessor = () => connector
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const identity = {
        streamID: "stale-read-stream",
        turnID: "stale-read-turn",
      }
      get().startRemoteStream(connector, "Question", "", identity)
      flush()
      get().appendRemoteStream(connector, "Answer must remain", "", identity)
      flush()
      let resolveOld!: (data: unknown) => void
      let ownerStarted = false
      fetchMock.mockImplementation((url) =>
        requestURL(url).searchParams.has("excludeConnectorBatches") !==
        nativeOrigin
          ? new Promise((resolve) => {
              resolveOld = resolve
            })
          : new Promise(() => {
              ownerStarted = true
            })
      )
      get().setConnectorPrivateHistory(connector, !nativeOrigin)
      flush()
      await waitFor(() => expect(resolveOld).toBeTypeOf("function"))
      get().confirmRemoteStreamCompletion(connector, "", identity)
      await waitFor(() => expect(ownerStarted).toBe(true))
      resolveOld({ items: [], nextCursor: "" })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Answer must remain" },
      ])
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-stale-read-turn")
      ).toBe(true)
    }
  )

  it.each([false, true])(
    "retires unknown-ID recovery after a fresh read with a fixed clock (native origin=%s)",
    async (nativeOrigin) => {
      const clock = vi.spyOn(Date, "now").mockReturnValue(1792780000000)
      try {
        activeThreadIdAccessor = () => connector
        const get = renderProvider()
        if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
        flush()
        await waitFor(() =>
          expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
        )
        const identity = {
          streamID: "fixed-clock-stream",
          turnID: "fixed-clock-turn",
        }
        get().startRemoteStream(connector, "Question", "", identity)
        flush()
        get().appendRemoteStream(connector, "Streamed answer", "", identity)
        flush()
        get().setConnectorPrivateHistory(connector, !nativeOrigin)
        flush()
        await waitFor(() =>
          expect(
            queryClient.getQueryData(nativeOrigin ? key() : privateKey())
          ).toBeDefined()
        )
        await waitFor(() => expect(get().isLoading()).toBe(false))
        const canonical = {
          ...memory("fixed-clock-canonical"),
          output: [{ type: "text", content: "Actual saved answer" }],
        }
        fetchMock.mockResolvedValue({ items: [canonical], nextCursor: "" })
        get().confirmRemoteStreamCompletion(connector, "", identity)
        await waitFor(() => expect(get().streamingAssistant()).toBeNull())
        expect(
          get()
            .messages()
            .find((message) => message.id === canonical.id)?.output
        ).toEqual(canonical.output)
        expect(
          get()
            .messages()
            .some((message) => message.id === "remote-fixed-clock-turn")
        ).toBe(false)
      } finally {
        clock.mockRestore()
      }
    }
  )

  it.each([false, true])(
    "does not mistake a local cache write for recovery hydration (native origin=%s)",
    async (nativeOrigin) => {
      activeThreadIdAccessor = () => connector
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const identity = {
        streamID: "cache-write-stream",
        turnID: "cache-write-turn",
      }
      get().startRemoteStream(connector, "Question", "", identity)
      flush()
      get().appendRemoteStream(connector, "Owned streamed answer", "", identity)
      flush()
      get().setConnectorPrivateHistory(connector, !nativeOrigin)
      flush()
      const selected = nativeOrigin ? key() : privateKey()
      await waitFor(() =>
        expect(queryClient.getQueryData(selected)).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      let resolveOwner!: (data: unknown) => void
      let resolveSelected!: (data: unknown) => void
      fetchMock.mockImplementation((url) =>
        requestURL(url).searchParams.has("excludeConnectorBatches") ===
        nativeOrigin
          ? new Promise((resolve) => {
              resolveOwner = resolve
            })
          : new Promise((resolve) => {
              resolveSelected = resolve
            })
      )
      get().confirmRemoteStreamCompletion(connector, "", identity)
      await waitFor(() => expect(resolveOwner).toBeTypeOf("function"))
      await new Promise((resolve) => setTimeout(resolve, 5))
      queryClient.setQueryData(selected, {
        pages: [{ items: [], nextCursor: "" }],
        pageParams: [""],
      })
      flush()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Owned streamed answer" },
      ])
      const canonical = {
        ...memory("cache-write-canonical"),
        output: [{ type: "text", content: "Actual saved answer" }],
      }
      resolveOwner({ items: [canonical], nextCursor: "" })
      await waitFor(() => expect(resolveSelected).toBeTypeOf("function"))
      expect(get().streamingAssistant()).not.toBeNull()
      resolveSelected({ items: [canonical], nextCursor: "" })
      await waitFor(() => expect(get().streamingAssistant()).toBeNull())
      expect(
        get()
          .messages()
          .find((message) => message.id === canonical.id)?.output
      ).toEqual(canonical.output)
    }
  )

  it.each([false, true])(
    "shows a hydrated retired canonical pair before its delayed terminal (native origin=%s)",
    async (nativeOrigin) => {
      activeThreadIdAccessor = () => connector
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const first = { streamID: "early-A-stream", turnID: "early-A-turn" }
      const second = { streamID: "current-B-stream", turnID: "current-B-turn" }
      get().startRemoteStream(connector, "Question A", "", first)
      flush()
      get().appendRemoteStream(connector, "Earlier partial answer", "", first)
      flush()
      get().startRemoteStream(connector, "Question B", "", second)
      flush()
      get().appendRemoteStream(connector, "Current B answer", "", second)
      flush()
      get().setRemotePairID(connector, "early-canonical-A", "", first)
      flush()
      const canonical = {
        ...memory("early-canonical-A"),
        output: [{ type: "text", content: "Full durable A answer" }],
      }
      fetchMock.mockResolvedValue({ items: [canonical], nextCursor: "" })
      get().setConnectorPrivateHistory(connector, !nativeOrigin)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const rows = get().messages()
      expect(
        rows.find((message) => message.id === canonical.id)?.output
      ).toEqual(canonical.output)
      expect(
        rows.filter((message) => message.id === canonical.id)
      ).toHaveLength(1)
      expect(rows.some((message) => message.id === "remote-early-A-turn")).toBe(
        false
      )
      expect(get().streamingAssistant()?.pendingMessageId).toBe(
        "remote-current-B-turn"
      )
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Current B answer" },
      ])
    }
  )

  it.each([false, true])(
    "does not accept an older-page success after a failed recovery head (native=%s)",
    async (native) => {
      activeThreadIdAccessor = () => connector
      fetchMock.mockResolvedValue({
        items: [memory("existing-head")],
        nextCursor: "older-cursor",
      })
      const get = renderProvider()
      if (native) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const identity = {
        streamID: "failed-head-stream",
        turnID: "failed-head-turn",
      }
      get().startRemoteStream(connector, "Question", "", identity)
      flush()
      get().appendRemoteStream(
        connector,
        "Owned answer must remain",
        "",
        identity
      )
      flush()
      fetchMock.mockRejectedValue(new Error("Synthetic recovery head failure"))
      get().confirmRemoteStreamCompletion(connector, "", identity)
      await waitFor(() => expect(get().isError()).toBe(true))
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Owned answer must remain" },
      ])
      expect(get().hasNextPage()).toBe(true)
      const before = fetchMock.mock.calls.length
      fetchMock.mockResolvedValue({
        items: [memory("older-only")],
        nextCursor: "",
      })
      await get().fetchNextPage()
      expect(fetchMock.mock.calls.length).toBeGreaterThan(before)
      expect(
        requestURL(fetchMock.mock.calls.at(-1)![0]).searchParams.get("cursor")
      ).toBe("older-cursor")
      expect(
        get()
          .messages()
          .some((message) => message.id === "older-only")
      ).toBe(true)
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Owned answer must remain" },
      ])
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-failed-head-turn")
      ).toBe(true)
      const canonical = {
        ...memory("actual-recovered-head"),
        output: [{ type: "text", content: "Actual saved answer" }],
      }
      fetchMock.mockResolvedValue({
        items: [canonical, memory("existing-head"), memory("older-only")],
        nextCursor: "",
      })
      await get().refetch()
      await waitFor(() => expect(get().streamingAssistant()).toBeNull())
      expect(
        get()
          .messages()
          .find((message) => message.id === canonical.id)?.output
      ).toEqual(canonical.output)
    }
  )

  const connector = "external:groupme-owned"
  const key = (uid = "user-1", graph = "", sessionID = connector) =>
    ["conversations", uid, graph, sessionID] as const
  const privateKey = (uid = "user-1", graph = "", sessionID = connector) =>
    [...key(uid, graph, sessionID), "connector-private"] as const
  const memory = (id: string, source = "connector_private") => ({
    id,
    source,
    input: [{ type: "text", content: id }],
    output: [],
    timestamp: new Date("2026-10-23T12:00:00Z"),
    score: 0,
    vector_distance: 0,
    depth: 0,
  })
  const requestURL = (arg: () => string) =>
    new URL(arg(), "https://example.test")

  it("resolves a captured feed using its current native classification after navigation", async () => {
    const [thread, setThread] = createSignal<string | null>(connector)
    const [graph, setGraph] = createSignal("")
    activeThreadIdAccessor = thread
    graphMocks.graph = graph
    const get = renderProvider()
    const scope = {
      uid: "user-1",
      accountVersion: 0,
      graphID: "",
      sessionID: connector,
    }
    expect(get().resolveConversationFeedKey(scope)).toEqual(key())
    get().setConnectorPrivateHistory(connector, true)
    flush()
    expect(get().resolveConversationFeedKey(scope)).toEqual(privateKey())
    const privateData = {
      pages: [{ items: [memory("retained-private")] }],
      pageParams: [""],
    }
    queryClient.setQueryData(privateKey(), privateData)
    flush()
    setThread("different-thread")
    flush()
    setGraph("different-graph")
    flush()
    expect(get().resolveConversationFeedKey(scope)).toEqual(privateKey())
    setThread(connector)
    flush()
    setGraph("")
    flush()
    get().setConnectorPrivateHistory(connector, false)
    flush()
    expect(get().resolveConversationFeedKey(scope)).toEqual(key())
    expect(queryClient.getQueryData(privateKey())).toEqual(privateData)
  })

  it("rejects a captured feed for a replaced account principal or generation", () => {
    const [principal, setPrincipal] = createSignal<{ uid: string } | null>({
      uid: "user-1",
    })
    const [version, setVersion] = createSignal(0)
    authMocks.user = principal
    authMocks.version = version
    const get = renderProvider()
    const scope = {
      uid: "user-1",
      accountVersion: 0,
      graphID: "",
      sessionID: connector,
    }
    expect(get().resolveConversationFeedKey(scope)).toEqual(key())
    setPrincipal({ uid: "user-2" })
    flush()
    expect(get().resolveConversationFeedKey(scope)).toBeNull()
    setPrincipal({ uid: "user-1" })
    flush()
    setVersion(1)
    flush()
    expect(get().resolveConversationFeedKey(scope)).toBeNull()
    setPrincipal(null)
    flush()
    expect(get().resolveConversationFeedKey(scope)).toBeNull()
  })

  it("rekeys a resolved native feed away from cached import-only pagination", async () => {
    activeThreadIdAccessor = () => connector
    const imported = memory("imported", "chat:groupme:group")
    queryClient.setQueryData(key(), {
      pages: [{ items: [imported], nextCursor: "import-cursor" }],
      pageParams: [""],
    })
    flush()
    fetchMock.mockImplementation(async (url) =>
      requestURL(url).searchParams.has("excludeConnectorBatches")
        ? { items: [], nextCursor: "" }
        : { items: [imported], nextCursor: "import-cursor" }
    )
    const get = renderProvider()
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((item) => item.id)
      ).toEqual(["imported"])
    )
    expect(get().hasNextPage()).toBe(true)
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() =>
      expect(queryClient.getQueryData(privateKey())).toBeDefined()
    )
    await waitFor(() => expect(get().hasNextPage()).toBe(false))
    expect(get().messages()).toEqual([])
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          requestURL(url).searchParams.get("excludeConnectorBatches") === "true"
      )
    ).toBe(true)
    expect(queryClient.getQueryData(key())).toMatchObject({
      pages: [{ items: [{ id: "imported" }], nextCursor: "import-cursor" }],
    })
    // A later legacy decision returns to its own unchanged, unfiltered cache.
    get().setConnectorPrivateHistory(connector, false)
    flush()
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((item) => item.id)
      ).toEqual(["imported"])
    )
    expect(get().hasNextPage()).toBe(true)
  })

  it("switches a pending ordinary read to native without adopting its late import page", async () => {
    activeThreadIdAccessor = () => connector
    let finishOrdinary!: (value: unknown) => void
    let finishPrivate!: (value: unknown) => void
    fetchMock.mockImplementation(
      (url) =>
        new Promise((resolve) => {
          if (
            requestURL(url).searchParams.get("excludeConnectorBatches") ===
            "true"
          )
            finishPrivate = resolve
          else finishOrdinary = resolve
        })
    )
    const get = renderProvider()
    await waitFor(() => expect(finishOrdinary).toBeTypeOf("function"))
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(finishPrivate).toBeTypeOf("function"))
    expect(get().messages()).toEqual([])
    finishPrivate({
      items: [memory("private-after-decision")],
      nextCursor: "",
    })
    await waitFor(() =>
      expect(get().messages()[0]?.id).toBe("private-after-decision")
    )
    finishOrdinary({
      items: [memory("late-import", "chat:groupme:group")],
      nextCursor: "import-cursor",
    })
    await Promise.resolve()
    expect(
      get()
        .messages()
        .map((item) => item.id)
    ).toEqual(["private-after-decision"])
    expect(get().hasNextPage()).toBe(false)
    expect(queryClient.getQueryData(privateKey())).toMatchObject({
      pages: [{ items: [{ id: "private-after-decision" }], nextCursor: "" }],
    })
  })

  it("keeps Main's existing key and request unchanged even if offered native mode", async () => {
    const get = renderProvider()
    get().setConnectorPrivateHistory("main", true)
    flush()
    await waitFor(() => expect(get().hasCachedFeed()).toBe(true))
    expect(
      queryClient.getQueryData(["conversations", "user-1", "", "main"])
    ).toBeDefined()
    expect(
      queryClient.getQueryData([
        "conversations",
        "user-1",
        "",
        "main",
        "connector-private",
      ])
    ).toBeUndefined()
    expect(
      fetchMock.mock.calls.every(
        ([url]) => !requestURL(url).searchParams.has("excludeConnectorBatches")
      )
    ).toBe(true)
  })

  it("paginates genuine older private, agent, quoted-text and attachment turns", async () => {
    activeThreadIdAccessor = () => connector
    const privateTurn = memory("private-turn")
    const agentTurn = {
      ...memory("agent-turn", "agent"),
      output: [{ type: "text", content: "Agent reply" }],
    }
    const quoted = {
      ...memory("quoted-turn", ""),
      input: [
        {
          type: "text",
          content: 'GroupMe Conversation="quoted prose" 2026-10-23',
        },
      ],
    }
    const attachment = {
      ...memory("attachment-turn"),
      input: [{ type: "image", content: "private-image.png" }],
    }
    fetchMock.mockImplementation(async (url) => {
      const params = requestURL(url).searchParams
      if (params.get("excludeConnectorBatches") !== "true")
        return { items: [], nextCursor: "" }
      return params.has("cursor")
        ? { items: [agentTurn, quoted, attachment], nextCursor: "" }
        : { items: [privateTurn], nextCursor: "private-cursor" }
    })
    const get = renderProvider()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(get().messages()).toHaveLength(1))
    expect(get().hasNextPage()).toBe(true)
    await get().fetchNextPage()
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((item) => item.id)
      ).toEqual([
        "private-turn",
        "agent-turn",
        "quoted-turn",
        "attachment-turn",
      ])
    )
    expect(get().hasNextPage()).toBe(false)
    const older = fetchMock.mock.calls
      .map(([url]) => requestURL(url))
      .find((url) => url.searchParams.has("cursor"))!
    expect(older.searchParams.get("excludeConnectorBatches")).toBe("true")
    expect(older.searchParams.get("cursor")).toBe("private-cursor")
  })

  it("scopes native classification by account version, UID, graph and exact session", async () => {
    const [thread, setThread] = createSignal<string | null>(connector)
    const [principal, setPrincipal] = createSignal<{ uid: string }>({
      uid: "user-1",
    })
    const [graph, setGraph] = createSignal("")
    const [version, setVersion] = createSignal(0)
    activeThreadIdAccessor = thread
    authMocks.user = principal
    graphMocks.graph = graph
    authMocks.version = version
    fetchMock.mockImplementation(async (url) => ({
      items: [
        memory(
          requestURL(url).searchParams.get("excludeConnectorBatches") === "true"
            ? "filtered"
            : "ordinary"
        ),
      ],
      nextCursor: "",
    }))
    const get = renderProvider()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("filtered"))
    for (const change of [
      () => setThread("other-thread"),
      () => {
        setThread(connector)
        flush()
        setGraph("other-graph")
        flush()
      },
      () => {
        setGraph("")
        flush()
        setPrincipal({ uid: "user-2" })
        flush()
      },
      () => {
        setPrincipal({ uid: "user-1" })
        flush()
        setVersion(1)
        flush()
      },
    ]) {
      change()
      await waitFor(() => expect(get().messages()[0]?.id).toBe("ordinary"))
      expect(
        requestURL(fetchMock.mock.calls.at(-1)![0]).searchParams.has(
          "excludeConnectorBatches"
        )
      ).toBe(false)
    }
    // A stale component cannot register an inactive session.
    setThread("other-thread")
    flush()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(get().hasCachedFeed()).toBe(true))
    expect(
      queryClient.getQueryData(privateKey("user-1", "", "other-thread"))
    ).toBeUndefined()
  })

  it("retires prior principal classifications while preserving current graphs and sessions", async () => {
    const [thread, setThread] = createSignal<string | null>(connector)
    const [principal, setPrincipal] = createSignal({ uid: "user-1" })
    const [graph, setGraph] = createSignal("")
    const [version, setVersion] = createSignal(0)
    activeThreadIdAccessor = thread
    authMocks.user = principal
    graphMocks.graph = graph
    authMocks.version = version
    fetchMock.mockImplementation(async (url) => ({
      items: [
        memory(
          requestURL(url).searchParams.has("excludeConnectorBatches")
            ? "filtered"
            : "ordinary"
        ),
      ],
      nextCursor: "",
    }))
    const get = renderProvider()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("filtered"))
    setPrincipal({ uid: "user-2" })
    flush()
    // A no-op false registration must still retire the previous principal.
    get().setConnectorPrivateHistory(connector, false)
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("ordinary"))
    setPrincipal({ uid: "user-1" })
    flush()
    // Revisit the same UID/version to expose stale registry membership. Cached
    // private data alone must not resurrect a retired classification.
    await waitFor(() => expect(get().messages()[0]?.id).toBe("ordinary"))
    get().setConnectorPrivateHistory(connector, true)
    flush()
    setThread("another-connector")
    flush()
    get().setConnectorPrivateHistory("another-connector", true)
    flush()
    setGraph("other-graph")
    flush()
    get().setConnectorPrivateHistory("another-connector", true)
    flush()
    setThread(connector)
    flush()
    setGraph("")
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("filtered"))
    setThread("another-connector")
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("filtered"))
    setGraph("other-graph")
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("filtered"))
    const before = fetchMock.mock.calls.length
    get().setConnectorPrivateHistory("another-connector", true)
    flush()
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledTimes(before)
    // A new version of the same principal also retires old registrations.
    setVersion(1)
    flush()
    get().setConnectorPrivateHistory("another-connector", false)
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("ordinary"))
    setVersion(0)
    flush()
    await waitFor(() => expect(get().messages()[0]?.id).toBe("ordinary"))
  })

  it.each(
    ["native", "legacy"].flatMap((origin) =>
      ["sse", "rollback", "remote", "durable-remote"].map((outcome) => [
        origin,
        outcome,
      ])
    )
  )(
    "%s source keeps a settled %s lifecycle correct through projection switches",
    async (origin, outcome) => {
      activeThreadIdAccessor = () => connector
      const imported = memory("imported-context", "chat:whatsapp:group")
      const reply = {
        ...memory("confirmed-private-pair"),
        input: [{ type: "text", content: "Private question" }],
        output: [{ type: "text", content: "Confirmed private answer" }],
      }
      fetchMock.mockImplementation(async (url) =>
        requestURL(url).searchParams.get("excludeConnectorBatches") === "true"
          ? { items: [], nextCursor: "" }
          : { items: [imported], nextCursor: "import-cursor" }
      )
      const get = renderProvider()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const native = origin === "native"
      get().setConnectorPrivateHistory(connector, native)
      flush()
      await waitFor(() =>
        expect(
          queryClient.getQueryData(native ? privateKey() : key())
        ).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      let pending: string
      const identity = {
        streamID: "mode-flip-stream",
        turnID: "mode-flip-turn",
      }
      if (outcome === "remote" || outcome === "durable-remote") {
        get().startRemoteStream(connector, "Private question", "", identity)
        flush()
        get().appendRemoteStream(
          connector,
          "Confirmed private answer",
          "",
          identity
        )
        flush()
        pending = "remote-mode-flip-turn"
      } else {
        pending = get().addOptimisticMessage(
          [{ type: "text", content: "Private question" }],
          connector
        )
        flush()
        get().updateOptimisticResponse("Confirmed private answer")
        flush()
      }
      get().setConnectorPrivateHistory(connector, !native)
      flush()
      const visibleKey = native ? key() : privateKey()
      await waitFor(() =>
        expect(queryClient.getQueryData(visibleKey)).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      expect(
        get()
          .messages()
          .find((message) => message.id === pending)?.input
      ).toEqual([{ type: "text", content: "Private question" }])
      expect(get().streamingAssistant()?.output).toEqual(reply.output)
      if (outcome === "remote" || outcome === "durable-remote")
        get().appendRemoteStream(connector, " after switching", "", identity)
      else get().updateOptimisticResponse(" after switching")
      flush()
      reply.output[0].content += " after switching"
      expect(get().streamingAssistant()?.output).toEqual(reply.output)
      if (outcome !== "rollback") {
        // This view may have loaded the canonical user pair before its
        // answer finished. Completion must replace that stale partial row.
        queryClient.setQueryData(visibleKey, {
          pages: [
            {
              items: [{ ...reply, output: [] }, ...(!native ? [] : [imported])],
              nextCursor: native ? "import-cursor" : "",
            },
          ],
          pageParams: [""],
        })
        flush()
      }
      fetchMock.mockImplementation(async (url) => ({
        items: [
          ...(outcome === "rollback" ? [] : [reply]),
          ...(requestURL(url).searchParams.get("excludeConnectorBatches") ===
          "true"
            ? []
            : [imported]),
        ],
        nextCursor:
          requestURL(url).searchParams.get("excludeConnectorBatches") === "true"
            ? ""
            : "import-cursor",
      }))
      if (outcome === "rollback") get().rollbackOptimisticMessage()
      else if (outcome === "sse") get().finalizeOptimisticMessage(reply.id)
      else if (outcome === "remote")
        get().finishRemoteStream(connector, reply.id, "", identity)
      else get().confirmRemoteStreamCompletion(connector, "", identity)
      const checkSettled = async () => {
        await waitFor(() => {
          const messages = get().messages()
          expect(messages.some((message) => message.id === pending)).toBe(false)
          const confirmed = messages.filter(
            (message) => message.id === reply.id
          )
          expect(confirmed.length).toBe(outcome === "rollback" ? 0 : 1)
          if (outcome !== "rollback")
            expect(JSON.stringify(confirmed[0].output)).toBe(
              JSON.stringify(reply.output)
            )
        })
      }
      await checkSettled()
      get().setConnectorPrivateHistory(connector, native)
      flush()
      await checkSettled()
      for (const cacheKey of [key(), privateKey()]) {
        const data = queryClient.getQueryData<{
          pages: Array<{ items: Array<{ id: string }> }>
        }>(cacheKey)
        expect(
          data?.pages
            .flatMap((page) => page.items)
            .some((item) => item.id === pending)
        ).toBe(false)
      }
      // A filtered view's rows and cursor never inherit the imported page.
      expect(queryClient.getQueryData(privateKey())).toMatchObject({
        pages: [{ nextCursor: "" }],
      })
      expect(
        JSON.stringify(queryClient.getQueryData(privateKey()))
      ).not.toContain("imported-context")
    }
  )

  it.each(
    ["native", "legacy"].flatMap((origin) =>
      ["sse", "remote"].flatMap((outcome) =>
        ["empty", "partial"].map((view) => [origin, outcome, view])
      )
    )
  )(
    "%s-origin %s preserves the confirmed pair through an offline view refresh with %s cached history",
    async (origin, outcome, view) => {
      activeThreadIdAccessor = () => connector
      const imported = memory("view-import", "chat:whatsapp:group")
      const reply = {
        ...memory("offline-confirmed"),
        input: [{ type: "text" as const, content: "Private question" }],
        output: [{ type: "text", content: "Known confirmed answer" }],
      }
      fetchMock.mockImplementation(async (url) => ({
        items: requestURL(url).searchParams.has("excludeConnectorBatches")
          ? []
          : [imported],
        nextCursor: requestURL(url).searchParams.has("excludeConnectorBatches")
          ? ""
          : "imports-more",
      }))
      const get = renderProvider()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      const native = origin === "native"
      get().setConnectorPrivateHistory(connector, native)
      flush()
      await waitFor(() =>
        expect(
          queryClient.getQueryData(native ? privateKey() : key())
        ).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      const identity = { streamID: "offline-stream", turnID: "offline-turn" }
      let pending: string
      if (outcome === "sse") {
        pending = get().addOptimisticMessage(reply.input, connector)
        flush()
        get().updateOptimisticResponse("Known confirmed answer")
        flush()
      } else {
        get().startRemoteStream(connector, "Private question", "", identity)
        flush()
        get().appendRemoteStream(
          connector,
          "Known confirmed answer",
          "",
          identity
        )
        flush()
        pending = "remote-offline-turn"
      }
      get().setConnectorPrivateHistory(connector, !native)
      flush()
      const visibleKey = native ? key() : privateKey()
      await waitFor(() =>
        expect(queryClient.getQueryData(visibleKey)).toBeDefined()
      )
      await waitFor(() => expect(get().isLoading()).toBe(false))
      const cursor = native ? "imports-more" : ""
      queryClient.setQueryData(visibleKey, {
        pages: [
          {
            items: [
              ...(view === "partial" ? [{ ...reply, output: [] }] : []),
              ...(native ? [imported] : []),
            ],
            nextCursor: cursor,
          },
        ],
        pageParams: [""],
      })
      flush()
      const unrelatedKeys = [
        privateKey("other-user"),
        privateKey("user-1", "other-graph"),
        privateKey("user-1", "", "other-session"),
      ]
      for (const foreign of unrelatedKeys)
        queryClient.setQueryData(foreign, {
          pages: [{ items: [memory("foreign")], nextCursor: "foreign-cursor" }],
          pageParams: [""],
        })
      flush()
      const foreignBefore = unrelatedKeys.map((cacheKey) =>
        JSON.stringify(queryClient.getQueryData(cacheKey))
      )
      let failRefresh!: (error: Error) => void
      fetchMock.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            failRefresh = reject
          })
      )
      if (outcome === "sse") get().finalizeOptimisticMessage(reply.id)
      else get().finishRemoteStream(connector, reply.id, "", identity)
      flush()
      const checkReceipt = () => {
        const confirmed = get()
          .messages()
          .filter((message) => message.id === reply.id)
        expect(confirmed.length).toBe(1)
        expect(JSON.stringify(confirmed[0].output)).toBe(
          JSON.stringify(reply.output)
        )
        expect(
          get()
            .messages()
            .some((message) => message.id === pending)
        ).toBe(false)
      }
      // No waitFor: the known receipt must outlive synchronous stream cleanup.
      checkReceipt()
      await waitFor(() => expect(failRefresh).toBeTypeOf("function"))
      checkReceipt()
      failRefresh(new Error("Synthetic offline view refresh"))
      await waitFor(() => expect(get().isError()).toBe(true))
      checkReceipt()
      expect(queryClient.getQueryData(visibleKey)).toMatchObject({
        pages: [{ nextCursor: cursor }],
      })
      expect(
        JSON.stringify(queryClient.getQueryData(privateKey()))
      ).not.toContain("view-import")
      expect(
        unrelatedKeys.map((cacheKey) =>
          JSON.stringify(queryClient.getQueryData(cacheKey))
        )
      ).toEqual(foreignBefore)
      get().setConnectorPrivateHistory(connector, native)
      flush()
      await waitFor(() =>
        expect(
          get()
            .messages()
            .filter((message) => message.id === reply.id).length
        ).toBe(1)
      )
      checkReceipt()
    }
  )

  it("keeps a receipt visible while a pre-completion view read is canceled and its later refresh fails", async () => {
    activeThreadIdAccessor = () => connector
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    await waitFor(() =>
      expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
    )
    get().addOptimisticMessage(
      [{ type: "text", content: "Private question" }],
      connector
    )
    flush()
    get().updateOptimisticResponse("Known confirmed answer")
    flush()
    const requests: Array<{
      resolve: (value: unknown) => void
      reject: (error: Error) => void
    }> = []
    fetchMock.mockImplementation(
      () => new Promise((resolve, reject) => requests.push({ resolve, reject }))
    )
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(requests.length).toBe(1))
    get().finalizeOptimisticMessage("confirmed-during-read")
    flush()
    const known = () =>
      get()
        .messages()
        .filter((message) => message.id === "confirmed-during-read")
    expect(known().length).toBe(1)
    expect(JSON.stringify(known()[0].output)).toBe(
      JSON.stringify([{ type: "text", content: "Known confirmed answer" }])
    )
    requests[0].resolve({ items: [], nextCursor: "" })
    await waitFor(() => expect(requests.length).toBe(2))
    expect(known().length).toBe(1)
    requests[1].reject(new Error("Synthetic offline refresh"))
    await waitFor(() => expect(get().isError()).toBe(true))
    expect(known().length).toBe(1)
    expect(JSON.stringify(known()[0].output)).toBe(
      JSON.stringify([{ type: "text", content: "Known confirmed answer" }])
    )
  })

  it.each([false, true])(
    "refreshes a canceled cold view after receipt and recovers its pagination after offline (native origin=%s)",
    async (native) => {
      activeThreadIdAccessor = () => connector
      const get = renderProvider()
      if (native) get().setConnectorPrivateHistory(connector, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().addOptimisticMessage(
        [{ type: "text", content: "Private question" }],
        connector
      )
      flush()
      get().updateOptimisticResponse("Known answer")
      flush()
      const requests: Array<{
        resolve: (value: unknown) => void
        reject: (error: Error) => void
      }> = []
      fetchMock.mockImplementation(
        () =>
          new Promise((resolve, reject) => requests.push({ resolve, reject }))
      )
      get().setConnectorPrivateHistory(connector, !native)
      flush()
      const selected = native ? key() : privateKey()
      await waitFor(() => expect(requests).toHaveLength(1))
      expect(queryClient.getQueryData(selected)).toBeUndefined()
      get().finalizeOptimisticMessage("cold-view-confirmed")
      flush()
      const receipt = () =>
        get()
          .messages()
          .find((message) => message.id === "cold-view-confirmed")
      expect(receipt()?.output).toEqual([
        { type: "text", content: "Known answer" },
      ])
      // The canceled pre-receipt request cannot erase the receipt. A distinct
      // replacement head GET must start without navigation or manual refetch.
      requests[0].resolve({ items: [], nextCursor: "" })
      await waitFor(() => expect(requests).toHaveLength(2))
      requests[1].reject(new Error("Synthetic replacement read offline"))
      await waitFor(() => expect(get().isError()).toBe(true))
      expect(receipt()?.output).toEqual([
        { type: "text", content: "Known answer" },
      ])
      const canonical = {
        ...memory("cold-view-confirmed"),
        output: [{ type: "text", content: "Known answer" }],
      }
      fetchMock.mockImplementation(async (url) =>
        requestURL(url).searchParams.has("cursor")
          ? { items: [memory("older-private")], nextCursor: "" }
          : { items: [canonical], nextCursor: "private-older-cursor" }
      )
      await get().refetch()
      await waitFor(() => expect(get().hasNextPage()).toBe(true))
      await get().fetchNextPage()
      expect(
        get()
          .messages()
          .some((message) => message.id === "older-private")
      ).toBe(true)
      expect(
        get()
          .messages()
          .filter((message) => message.id === canonical.id)
      ).toHaveLength(1)
      expect(
        requestURL(fetchMock.mock.calls.at(-1)![0]).searchParams.get("cursor")
      ).toBe("private-older-cursor")
    }
  )

  it.each(
    [false, true].flatMap((native) =>
      (["sse", "remote", "retired"] as const).map((terminal) => ({
        native,
        terminal,
      }))
    )
  )(
    "keeps newer manual cache writes when canceling a receipt's owner read (native=$native, terminal=$terminal)",
    async ({ native, terminal }) => {
      activeThreadIdAccessor = () => connector
      fetchMock.mockResolvedValue({
        items: [memory("existing-head")],
        nextCursor: "existing-cursor",
      })
      const get = renderProvider()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      if (native) {
        get().setConnectorPrivateHistory(connector, true)
        flush()
        await waitFor(() =>
          expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
        )
      }
      const owner = native ? privateKey() : key()
      const identity = {
        streamID: "manual-write-stream",
        turnID: "manual-write-turn",
      }
      if (terminal === "sse") {
        get().addOptimisticMessage(
          [{ type: "text", content: "Owned question" }],
          connector
        )
        flush()
        get().updateOptimisticResponse("Owned completed answer")
        flush()
      } else {
        get().startRemoteStream(connector, "Owned question", "", identity)
        flush()
        get().appendRemoteStream(
          connector,
          "Owned completed answer",
          "",
          identity
        )
        flush()
        if (terminal === "retired")
          get().startRemoteStream(connector, "Next question", "", {
            streamID: "newer-live",
            turnID: "newer-live",
          })
        flush()
      }
      const reads: {
        signal: AbortSignal
        reject: (error: Error) => void
        resolve: (value: unknown) => void
      }[] = []
      fetchMock.mockImplementation(
        (_url, _schema, options) =>
          new Promise((resolve, reject) => {
            reads.push({ signal: options.signal, resolve, reject })
          })
      )
      void get().refetch()
      await waitFor(() => expect(reads).toHaveLength(1))
      // An independent optimistic/WebSocket cache projection arrives AFTER the
      // GET starts. This uses TanStack's actual public manual-write API.
      type Cache = {
        pages: { items: ReturnType<typeof memory>[]; nextCursor: string }[]
        pageParams: string[]
      }
      queryClient.setQueryData<Cache>(owner, (data) => ({
        ...data!,
        pages: data!.pages.map((page, index) =>
          index === 0
            ? {
                ...page,
                items: [memory("newer-independent-write"), ...page.items],
              }
            : page
        ),
      }))
      flush()
      const cachedIDs = () =>
        queryClient
          .getQueryData<Cache>(owner)
          ?.pages.flatMap((page) => page.items.map((item) => item.id))
      expect(cachedIDs()).toContain("newer-independent-write")
      expect(reads[0].signal.aborted).toBe(false)
      if (terminal === "sse")
        get().finalizeOptimisticMessage("confirmed-owned-pair")
      else
        get().finishRemoteStream(
          connector,
          "confirmed-owned-pair",
          "",
          identity
        )
      flush()
      expect(reads[0].signal.aborted).toBe(true)
      expect(cachedIDs()).toContain("newer-independent-write")
      await waitFor(() => expect(reads).toHaveLength(2))
      expect(get().isError()).toBe(false)
      reads[0].resolve({ items: [], nextCursor: "" })
      reads[1].reject(new Error("Synthetic post-cancellation offline read"))
      await waitFor(() => expect(get().isError()).toBe(true))
      expect(cachedIDs()).toContain("newer-independent-write")
      expect(cachedIDs()).toContain("confirmed-owned-pair")
      expect(queryClient.getQueryData<Cache>(owner)?.pages[0].nextCursor).toBe(
        "existing-cursor"
      )
      expect(
        get()
          .messages()
          .find((item) => item.id === "newer-independent-write")?.input
      ).toEqual([{ type: "text", content: "newer-independent-write" }])
    }
  )

  it.each(
    [false, true].flatMap((native) =>
      [false, true].flatMap((hydrated) =>
        (["remote", "sse", "retired"] as const).map((terminal) => ({
          native,
          hydrated,
          terminal,
        }))
      )
    )
  )(
    "preserves a receipt against its own stale GET and recovers pagination after offline (native=$native, hydrated=$hydrated, terminal=$terminal)",
    async ({ native, hydrated, terminal }) => {
      activeThreadIdAccessor = () => connector
      const owner = native ? privateKey() : key()
      const requests: Array<{
        url: URL
        signal: AbortSignal | undefined
        resolve: (value: unknown) => void
        reject: (error: Error) => void
      }> = []
      const holdReads = () =>
        fetchMock.mockImplementation(
          (url, _schema, options) =>
            new Promise((resolve, reject) =>
              requests.push({
                url: requestURL(url),
                signal: options?.signal,
                resolve,
                reject,
              })
            )
        )
      if (!native && !hydrated) holdReads()
      const get = renderProvider()
      if (!native && !hydrated) {
        // The reverse classification can reopen an ordinary cache whose first
        // GET was aborted while the native view was selected.
        queryClient.setQueryData(privateKey(), {
          pages: [{ items: [memory("previous-private-head")], nextCursor: "" }],
          pageParams: [""],
        })
        flush()
        get().setConnectorPrivateHistory(connector, true)
        flush()
        await waitFor(() => expect(get().hasCachedFeed()).toBe(true))
        get().setConnectorPrivateHistory(connector, false)
        flush()
        expect(queryClient.getQueryData(owner)).toBeUndefined()
      }
      if (native || hydrated) {
        await waitFor(() =>
          expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
        )
        if (native) {
          // Opening a native projection from the cached imported feed starts
          // a new head GET whose result does not yet include the coming turn.
          queryClient.setQueryData(key(), {
            pages: [
              {
                items: [memory("ordinary-import", "chat:groupme")],
                nextCursor: "ordinary-import-cursor",
              },
            ],
            pageParams: [""],
          })
          flush()
          if (!hydrated) holdReads()
          get().setConnectorPrivateHistory(connector, true)
          flush()
          if (hydrated)
            await waitFor(() =>
              expect(queryClient.getQueryState(owner)?.fetchStatus).toBe("idle")
            )
        }
      }
      if (hydrated)
        queryClient.setQueryData(owner, {
          pages: [
            { items: [memory("existing-head")], nextCursor: "existing-older" },
          ],
          pageParams: [""],
        })
      else
        await waitFor(() =>
          expect(requests.some((request) => !request.signal?.aborted)).toBe(
            true
          )
        )

      const identity = { streamID: "owner-stream", turnID: "owner-turn" }
      if (terminal === "sse") {
        get().addOptimisticMessage(
          [{ type: "text", content: "Owner question" }],
          connector
        )
        flush()
        get().updateOptimisticResponse("Receipt-proven answer")
        flush()
      } else {
        get().startRemoteStream(connector, "Owner question", "", identity)
        flush()
        get().appendRemoteStream(
          connector,
          "Receipt-proven answer",
          "",
          identity
        )
        flush()
        if (terminal === "retired") {
          const successor = { streamID: "successor", turnID: "successor" }
          get().startRemoteStream(connector, "Newer question", "", successor)
          flush()
          get().appendRemoteStream(connector, "Newer answer", "", successor)
          flush()
        }
      }
      // Local sends cancel their creation-time read. Start another real head
      // read through the public hook, also exercising warm owner refetches.
      if (hydrated || terminal === "sse") {
        holdReads()
        void get().refetch()
      }
      await waitFor(() =>
        expect(requests.some((request) => !request.signal?.aborted)).toBe(true)
      )
      const stale = requests.findLast((request) => !request.signal?.aborted)!
      const requestCount = requests.length
      const canonical = {
        ...memory("owner-confirmed"),
        output: [{ type: "text", content: "Receipt-proven answer" }],
      }
      if (terminal === "sse") get().finalizeOptimisticMessage(canonical.id)
      else get().finishRemoteStream(connector, canonical.id, "", identity)
      flush()
      const receipt = () =>
        get()
          .messages()
          .filter((message) => message.id === canonical.id)
      await waitFor(() => expect(receipt()).toHaveLength(1))
      expect(receipt()[0].output).toEqual(canonical.output)
      // Even a transport which resolves after abort cannot commit the old head.
      stale.resolve({ items: [], nextCursor: "" })
      await waitFor(() =>
        expect(
          stale.signal?.aborted ||
            queryClient.getQueryState(owner)?.fetchStatus === "idle"
        ).toBe(true)
      )
      expect(
        queryClient
          .getQueryData<{ pages: Array<{ items: Array<{ id: string }> }> }>(
            owner
          )
          ?.pages.flatMap((page) => page.items.map((message) => message.id))
      ).toContain(canonical.id)
      expect(stale.signal?.aborted).toBe(true)
      await waitFor(() => expect(requests).toHaveLength(requestCount + 1))
      const replacement = requests.at(-1)!
      expect(replacement.url.searchParams.has("cursor")).toBe(false)
      expect(replacement.url.searchParams.has("excludeConnectorBatches")).toBe(
        native
      )
      replacement.reject(new Error("Synthetic owner replacement offline"))
      await waitFor(() => expect(get().isError()).toBe(true))
      expect(receipt()).toHaveLength(1)
      expect(receipt()[0].output).toEqual(canonical.output)
      expect(queryClient.getQueryData(owner)).toMatchObject({
        pages: [{ nextCursor: hydrated ? "existing-older" : "" }],
      })
      if (terminal === "retired") {
        expect(get().messages()[0].id).toBe("remote-successor")
        expect(get().streamingAssistant()?.output).toEqual([
          { type: "text", content: "Newer answer" },
        ])
      }
      fetchMock.mockImplementation(async (url) =>
        requestURL(url).searchParams.has("cursor")
          ? { items: [memory("recovered-older")], nextCursor: "" }
          : {
              items: [
                canonical,
                ...(hydrated ? [memory("existing-head")] : []),
              ],
              nextCursor: "recovered-older-cursor",
            }
      )
      await get().refetch()
      await waitFor(() => expect(get().hasNextPage()).toBe(true))
      await get().fetchNextPage()
      expect(receipt()).toHaveLength(1)
      expect(receipt()[0].output).toEqual(canonical.output)
      expect(
        get()
          .messages()
          .some((message) => message.id === "recovered-older")
      ).toBe(true)
      expect(
        requestURL(fetchMock.mock.calls.at(-1)![0]).searchParams.get("cursor")
      ).toBe("recovered-older-cursor")
      if (native)
        expect(JSON.stringify(queryClient.getQueryData(owner))).not.toContain(
          "ordinary-import"
        )
    }
  )

  it("cancels only the receipt owner's in-flight scope", async () => {
    activeThreadIdAccessor = () => connector
    const get = renderProvider()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() => expect(get().isLoading()).toBe(false))
    const foreignKeys = [
      privateKey("foreign-user"),
      privateKey("user-1", "foreign-graph"),
      privateKey("user-1", "", "foreign-thread"),
    ]
    const foreignReads: Array<{
      signal: AbortSignal
      resolve: (value: unknown) => void
    }> = []
    const foreignFetches = foreignKeys.map((foreignKey) => {
      queryClient.setQueryData(foreignKey, {
        pages: [
          { items: [memory("foreign-row")], nextCursor: "foreign-cursor" },
        ],
        pageParams: [""],
      })
      flush()
      return queryClient.fetchInfiniteQuery({
        queryKey: foreignKey,
        initialPageParam: "",
        getNextPageParam: () => undefined,
        queryFn: ({ signal }) =>
          new Promise((resolve) => foreignReads.push({ signal, resolve })),
        staleTime: 0,
      })
    })
    const before = foreignKeys.map((cacheKey) =>
      JSON.stringify(queryClient.getQueryData(cacheKey))
    )
    const ownerRequests: Array<{
      signal: AbortSignal
      resolve: (value: unknown) => void
    }> = []
    fetchMock.mockImplementation(
      (_url, _schema, options) =>
        new Promise((resolve) =>
          ownerRequests.push({
            signal: options.signal,
            resolve,
          })
        )
    )
    void get().refetch()
    await waitFor(() => expect(ownerRequests).toHaveLength(1))
    const identity = { streamID: "scoped", turnID: "scoped" }
    get().startRemoteStream(connector, "Scoped question", "", identity)
    flush()
    get().appendRemoteStream(connector, "Scoped answer", "", identity)
    flush()
    get().finishRemoteStream(connector, "scoped-confirmed", "", identity)
    flush()
    await waitFor(() => expect(ownerRequests).toHaveLength(2))
    expect(ownerRequests[0].signal.aborted).toBe(true)
    expect(foreignReads).toHaveLength(3)
    expect(foreignReads.map((read) => read.signal.aborted)).toEqual([
      false,
      false,
      false,
    ])
    expect(
      foreignKeys.map((cacheKey) =>
        JSON.stringify(queryClient.getQueryData(cacheKey))
      )
    ).toEqual(before)
    for (const read of foreignReads) read.resolve({ items: [], nextCursor: "" })
    await Promise.all(foreignFetches)
  })

  it("keeps background optimistic finalization and completion hydration in the captured native cache", async () => {
    const [thread, setThread] = createSignal<string | null>(connector)
    activeThreadIdAccessor = thread
    const durable = memory("canonical-reply")
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await waitFor(() =>
      expect(queryClient.getQueryData(privateKey())).toBeDefined()
    )
    const pending = get().addOptimisticMessage(
      [{ type: "text", content: "Private question" }],
      connector
    )
    flush()
    setThread("ordinary-agent")
    flush()
    get().updateOptimisticResponse("Private answer")
    flush()
    get().finalizeOptimisticMessage("final-private")
    flush()
    await waitFor(() =>
      expect(queryClient.getQueryData(privateKey())).toMatchObject({
        pages: [{ items: [{ id: "final-private" }] }],
      })
    )
    // Both projections are the same private turn; the unrelated thread below
    // must stay isolated even when a completed pair is adopted across views.
    expect(queryClient.getQueryData(key())).toMatchObject({
      pages: [{ items: [{ id: "final-private" }] }],
    })
    expect(
      JSON.stringify(
        queryClient.getQueryData(key("user-1", "", "ordinary-agent")) ?? {}
      )
    ).not.toContain(pending)
    get().startRemoteStream(connector, "Background private question", "", {
      streamID: "background-stream",
      turnID: "background-turn",
    })
    flush()
    fetchMock.mockImplementation(async () => ({
      items: [durable],
      nextCursor: "",
    }))
    get().confirmRemoteStreamCompletion(connector, "", {
      streamID: "background-stream",
      turnID: "background-turn",
    })
    await waitFor(() =>
      expect(queryClient.getQueryData(privateKey())).toMatchObject({
        pages: [{ items: [{ id: "canonical-reply" }] }],
      })
    )
    expect(
      requestURL(fetchMock.mock.calls.at(-1)![0]).searchParams.get(
        "excludeConnectorBatches"
      )
    ).toBe("true")
  })
})

describe("cached conversation startup", () => {
  it("skips empty cached pages and reports when no older page remains", async () => {
    const pair = (id: string) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    const pages = [
      { items: [pair("newest")], nextCursor: "1" },
      ...Array.from({ length: 12 }, (_, i) => ({
        items: [],
        nextCursor: String(i + 2),
      })),
      { items: [pair("older")], nextCursor: "" },
    ]
    queryClient.setQueryData(["conversations", "user-1", "", "main"], {
      pages,
      pageParams: pages.map((_, i) => String(i)),
    })
    fetchMock.mockImplementation(async (url: () => string) => {
      const cursor = new URL(url(), "https://example.test").searchParams.get(
        "cursor"
      )
      return pages[cursor ? Number(cursor) : 0]
    })
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().hasUnrevealedPages()).toBe(true))
    await waitFor(() => expect(ctx().isFetching()).toBe(false))
    expect(await ctx().fetchNextPageIfIdle()).toBe(true)
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["newest", "older"])
    )
    expect(await ctx().fetchNextPageIfIdle()).toBe(false)
  })

  it("reads as many older rows as a jump asks for, once", async () => {
    const limits: (string | null)[] = []
    fetchMock.mockImplementation(async (url: () => string) => {
      const params = new URL(url(), "https://example.test").searchParams
      const cursor = params.get("cursor")
      limits.push(params.get("limit"))
      return {
        items: [
          {
            id: `pair-${cursor ?? 0}`,
            input: [],
            output: [],
            timestamp: new Date(),
            score: 0,
            vector_distance: 0,
            depth: 0,
          },
        ],
        nextCursor: String(Number(cursor ?? 0) + 1),
      }
    })
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().messages()).toHaveLength(1))
    await waitFor(() => expect(ctx().isFetching()).toBe(false))
    limits.length = 0
    expect(await ctx().fetchNextPageIfIdle(false, 20)).toBe(true)
    expect(await ctx().fetchNextPageIfIdle()).toBe(true)
    expect(limits).toEqual(["20", "5"])
  })

  it.each([false, true])(
    "preserves manual and automatic page failure contracts (automatic=%s)",
    async (automatic) => {
      fetchMock.mockImplementation(async (url: () => string) => {
        if (new URL(url(), "https://example.test").searchParams.get("cursor"))
          throw new Error("older page unavailable")
        return {
          items: [
            {
              id: "newest",
              input: [],
              output: [],
              timestamp: new Date(),
              score: 0,
              vector_distance: 0,
              depth: 0,
            },
          ],
          nextCursor: "older-cursor",
        }
      })
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().hasNextPage()).toBe(true))
      if (automatic)
        await expect(ctx().fetchNextPageIfIdle()).rejects.toThrow(
          "older page unavailable"
        )
      else await expect(ctx().fetchNextPage()).resolves.toBeUndefined()
    }
  )

  it("does not start automatic older paging while a refresh is in flight", async () => {
    const pair = (id: string) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    let blockRefresh = false
    let releaseRefresh!: () => void
    const held = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    const cursors: (string | null)[] = []
    fetchMock.mockImplementation(async (url: () => string) => {
      const cursor = new URL(url(), "https://example.test").searchParams.get(
        "cursor"
      )
      cursors.push(cursor)
      if (!cursor && blockRefresh) await held
      return cursor
        ? { items: [pair("older")], nextCursor: "" }
        : { items: [pair("newest")], nextCursor: "older-cursor" }
    })
    const ctx = renderProvider()
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["newest"])
    )
    blockRefresh = true
    const beforeRefresh = cursors.length
    const refresh = ctx().refetch()
    await waitFor(() => expect(cursors.length).toBeGreaterThan(beforeRefresh))
    expect(await ctx().fetchNextPageIfIdle()).toBe(false)
    expect(cursors).not.toContain("older-cursor")
    blockRefresh = false
    releaseRefresh()
    await refresh
    expect(await ctx().fetchNextPageIfIdle()).toBe(true)
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["newest", "older"])
    )
  })

  describe("an older page the reader left before it arrived (DITTO-2802)", () => {
    const pair = (id: string) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    const mainKey = ["conversations", "user-1", "", "main"]
    const ids = (ctx: () => ConversationContext) =>
      ctx()
        .messages()
        .map((m) => m.id)
    // History is newest → older-1 → older-2. The page at `gates.hold` waits
    // until released or aborted; the head answers at once unless `holdHead`.
    const NEXT: Record<string, { id: string; next: string }> = {
      "": { id: "newest", next: "c1" },
      c1: { id: "older-1", next: "c2" },
      c2: { id: "older-2", next: "" },
    }
    const feed = () => {
      const older: AbortSignal[] = []
      const head: AbortSignal[] = []
      const cursors: (string | null)[] = []
      const gates = { hold: "c1" as string | null, holdHead: false }
      let releaseOlder!: () => void
      let releaseHead!: () => void
      const olderGate = new Promise<void>((r) => (releaseOlder = r))
      const headGate = new Promise<void>((r) => (releaseHead = r))
      const wait = (gate: Promise<void>, signal?: AbortSignal) =>
        new Promise<void>((resolve, reject) => {
          void gate.then(resolve)
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          })
        })
      fetchMock.mockImplementation(
        async (
          url: () => string,
          _schema: unknown,
          init?: { signal?: AbortSignal }
        ) => {
          const cursor =
            new URL(url(), "https://example.test").searchParams.get("cursor") ??
            ""
          cursors.push(cursor)
          if (!cursor && gates.holdHead) {
            if (init?.signal) head.push(init.signal)
            await wait(headGate, init?.signal)
          }
          if (cursor && cursor === gates.hold) {
            if (init?.signal) older.push(init.signal)
            await wait(olderGate, init?.signal)
          }
          const { id, next } = NEXT[cursor]
          return { items: [pair(id)], nextCursor: next }
        }
      )
      return {
        older,
        head,
        cursors,
        gates,
        releaseOlder: () => {
          gates.hold = null
          releaseOlder()
        },
        releaseHead: () => {
          gates.holdHead = false
          releaseHead()
        },
      }
    }
    const openMain = async () => {
      const ctx = renderProvider()
      await waitFor(() => expect(ids(ctx)).toEqual(["newest"]))
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      return ctx
    }

    it("aborts it, keeps the pages held, and asks for the same cursor next", async () => {
      const page = feed()
      page.gates.hold = "c2"
      const ctx = await openMain()
      // Two pages held before the reader asks for a third.
      expect(await ctx().fetchNextPageIfIdle()).toBe(true)
      await waitFor(() => expect(ids(ctx)).toEqual(["newest", "older-1"]))
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      const load = ctx().fetchNextPageIfIdle()
      await waitFor(() => expect(page.older).toHaveLength(1))
      expect(ctx().isFetchingNextPage()).toBe(true)

      expect(ctx().cancelOlderPageFetch()).toBe(true)
      expect(page.older[0].aborted).toBe(true)
      // No page was added, and the caller is told so.
      expect(await load).toBe(false)
      expect(
        (queryClient.getQueryData(mainKey) as { pageParams: unknown[] })
          .pageParams
      ).toEqual(["", "c1"])
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      expect(ids(ctx)).toEqual(["newest", "older-1"])
      expect(ctx().hasNextPage()).toBe(true)
      expect(ctx().cancelOlderPageFetch()).toBe(false)

      page.releaseOlder()
      expect(await ctx().fetchNextPageIfIdle()).toBe(true)
      await waitFor(() =>
        expect(ids(ctx)).toEqual(["newest", "older-1", "older-2"])
      )
      expect(page.cursors.filter(Boolean)).toEqual(["c1", "c2", "c2"])
    })

    it("keeps a row written to the feed while it was in flight", async () => {
      const page = feed()
      const ctx = await openMain()
      const load = ctx().fetchNextPageIfIdle()
      await waitFor(() => expect(page.older).toHaveLength(1))
      // A frame from another device lands mid-request.
      queryClient.setQueryData(
        mainKey,
        (old: { pages: { items: unknown[] }[]; pageParams: unknown[] }) => ({
          ...old,
          pages: [
            {
              ...old.pages[0],
              items: [pair("arrived"), ...old.pages[0].items],
            },
            ...old.pages.slice(1),
          ],
        })
      )
      expect(ctx().cancelOlderPageFetch()).toBe(true)
      expect(await load).toBe(false)
      await waitFor(() => expect(ids(ctx)).toEqual(["arrived", "newest"]))
    })

    it("leaves a head refresh running", async () => {
      const page = feed()
      const ctx = await openMain()
      const load = ctx().fetchNextPageIfIdle()
      await waitFor(() => expect(page.older).toHaveLength(1))
      // A refresh takes the feed over from the older page (cancelRefetch).
      page.gates.holdHead = true
      const refresh = ctx().refetch()
      await waitFor(() => expect(page.head).toHaveLength(1))
      expect(ctx().cancelOlderPageFetch()).toBe(false)
      expect(page.head[0].aborted).toBe(false)
      page.releaseOlder()
      page.releaseHead()
      await refresh
      await load
      expect(page.head[0].aborted).toBe(false)
    })
  })

  it.each([0, 1, 13])(
    "keeps the loaded message range across a refresh with %s new head pairs",
    async (arrivals) => {
      const pair = (i: number) => ({
        id: `pair-${i}`,
        input: [{ type: "text", content: `${i}` }],
        output: [],
        timestamp: new Date(1_800_000_000_000 - i * 60_000),
        score: 0,
        vector_distance: 0,
        depth: 0,
      })
      let newest = 0
      const deleted = new Set<number>()
      let failCursor: string | undefined
      fetchMock.mockImplementation(async (url: () => string) => {
        const params = new URL(url(), "https://example.test").searchParams
        const cursor = params.get("cursor")
        if (cursor === failCursor)
          throw new Error("offline during range refresh")
        const start = cursor === null ? newest : Number(cursor)
        const available = Array.from(
          { length: 40 - newest },
          (_, j) => newest + j
        ).filter((i) => i >= start && !deleted.has(i))
        const selected = available.slice(0, 5)
        return {
          items: selected.map(pair),
          nextCursor: available.length > 5 ? String(selected.at(-1)! + 1) : "",
        }
      })
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().messages().length).toBe(5))
      await ctx().fetchNextPage()
      await waitFor(() =>
        expect(
          ctx()
            .messages()
            .map((m) => m.id)
        ).toEqual(Array.from({ length: 10 }, (_, i) => `pair-${i}`))
      )
      newest = -arrivals
      await ctx().refetch()
      await waitFor(() =>
        expect(ctx().messages()[0]?.id).toBe(`pair-${-arrivals}`)
      )
      for (let i = -arrivals; i < 10; i++)
        expect(
          ctx()
            .messages()
            .some((m) => m.id === `pair-${i}`)
        ).toBe(true)
      expect(
        new Set(
          ctx()
            .messages()
            .map((m) => m.id)
        ).size
      ).toBe(ctx().messages().length)
      // Refresh must not resurrect server deletions, including a deleted old boundary.
      deleted.add(3)
      deleted.add(9)
      await ctx().refetch()
      expect(
        ctx()
          .messages()
          .some((m) => m.id === "pair-3" || m.id === "pair-9")
      ).toBe(false)
      expect(
        ctx()
          .messages()
          .some((m) => m.id === "pair-8")
      ).toBe(true)
      const before = ctx()
        .messages()
        .map((m) => m.id)
      const oldest = Number(before.at(-1)!.replace("pair-", ""))
      await ctx().fetchNextPage()
      await waitFor(() =>
        expect(
          ctx()
            .messages()
            .some((m) => m.id === `pair-${oldest + 1}`)
        ).toBe(true)
      )
      // A later page failure must not publish a partial refreshed head.
      const stable = ctx()
        .messages()
        .map((m) => m.id)
      newest -= 6
      failCursor = String(newest + 5)
      await ctx().refetch()
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(stable)
    }
  )

  it.each([1, 2])(
    "preserves %s revealed page boundaries when older cached pages stay hidden",
    async (revealedPages) => {
      let newest = 0
      const pair = (i: number) => ({
        id: `visible-${i}`,
        input: [],
        output: [],
        timestamp: new Date(1_800_000_000_000 - i * 1000),
        score: 0,
        vector_distance: 0,
        depth: 0,
      })
      const key = ["conversations", "user-1", "", "main"]
      queryClient.setQueryData(key, {
        pages: [
          {
            items: Array.from({ length: 5 }, (_, i) => pair(i)),
            nextCursor: "5",
          },
          {
            items: Array.from({ length: 10 }, (_, i) => pair(i + 5)),
            nextCursor: "15",
          },
          {
            items: Array.from({ length: 5 }, (_, i) => pair(i + 15)),
            nextCursor: "20",
          },
        ],
        pageParams: ["", "5", "15"],
      })
      flush()
      fetchMock.mockImplementation(async (url: () => string) => {
        const cursor = new URL(url(), "https://example.test").searchParams.get(
          "cursor"
        )
        const start = cursor === null ? newest : Number(cursor)
        return {
          items: Array.from({ length: 5 }, (_, i) => pair(start + i)),
          nextCursor: String(start + 5),
        }
      })
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().messages().length).toBe(5))
      if (revealedPages === 2) {
        await ctx().fetchNextPage()
        flush()
      }
      const before = ctx()
        .messages()
        .map((m) => m.id)
      expect(before).toHaveLength(revealedPages === 1 ? 5 : 15)
      newest = -7
      await ctx().refetch()
      await waitFor(() => expect(ctx().messages()[0]?.id).toBe("visible--7"))
      const after = ctx()
        .messages()
        .map((m) => m.id)
      for (const id of before) expect(after).toContain(id)
      expect(new Set(after).size).toBe(after.length)
      // The fix must not reveal all persisted history as a shortcut.
      expect(after).not.toContain("visible-19")
      await ctx().fetchNextPage()
      await waitFor(() =>
        expect(ctx().messages().length).toBeGreaterThan(after.length)
      )
    }
  )

  it("refreshes a single cached page through its old boundary", async () => {
    let newest = 0
    const pair = (i: number) => ({
      id: `p${i}`,
      input: [],
      output: [],
      timestamp: new Date(1_800_000_000_000 - i * 1000),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    fetchMock.mockImplementation(async (url: () => string) => {
      const cursor = new URL(url(), "https://example.test").searchParams.get(
        "cursor"
      )
      const start = cursor === null ? newest : Number(cursor)
      return {
        items: Array.from({ length: 5 }, (_, i) => pair(start + i)),
        nextCursor: String(start + 5),
      }
    })
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().messages().length).toBe(5))
    newest = -7
    await ctx().refetch()
    expect(ctx().messages()[0]?.id).toBe("p-7")
    expect(
      ctx()
        .messages()
        .some((m) => m.id === "p4")
    ).toBe(true)
  })

  describe("catching up on newer messages", () => {
    const key = ["conversations", "user-1", "", "main"]
    const pair = (id: string, age = 0) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(1_800_000_000_000 - age * 1000),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    const cachedHead = (updatedAt: number) =>
      queryClient.setQueryData(
        key,
        {
          pages: [{ items: [pair("cached")], nextCursor: "" }],
          pageParams: [""],
        },
        { updatedAt }
      )
    // Holds every request until released, so a refresh can be observed.
    const holdReads = () => {
      const waiting: (() => void)[] = []
      fetchMock.mockImplementation(async () => {
        await new Promise<void>((resolve) => waiting.push(resolve))
        return { items: [pair("newest"), pair("cached", 1)], nextCursor: "" }
      })
      return () => {
        for (const resolve of waiting.splice(0)) resolve()
      }
    }
    const openLive = async () => {
      const release = holdReads()
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().isFetching()).toBe(true))
      release()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      return { ctx, release }
    }
    const refresh = async (
      ctx: () => ConversationContext,
      release: () => void
    ) => {
      void queryClient.invalidateQueries({ queryKey: key })
      await waitFor(() => expect(ctx().isFetching()).toBe(true))
      const catchingUp = ctx().isCatchingUp()
      release()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      return catchingUp
    }

    afterEach(() => {
      vi.useRealTimers()
      publishChatSocketConnected(false)
      flush()
    })

    it("reports a conversation opened from cache until its head arrives", async () => {
      cachedHead(Date.now() - 60 * 60 * 1000)
      const release = holdReads()
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().isFetching()).toBe(true))
      expect(ctx().isCatchingUp()).toBe(true)
      release()
      await waitFor(() => expect(ctx().isCatchingUp()).toBe(false))
      expect(ctx().messages()[0]?.id).toBe("newest")
    })

    it("stays quiet when an open, current conversation refreshes", async () => {
      const { ctx, release } = await openLive()
      expect(await refresh(ctx, release)).toBe(false)
      expect(await refresh(ctx, release)).toBe(false)
    })

    it("stays quiet after the reader sends, even if the opening read never finished", async () => {
      cachedHead(Date.now() - 60 * 60 * 1000)
      const release = holdReads()
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().isCatchingUp()).toBe(true))
      ctx().addOptimisticMessage([{ type: "text", content: "hi" }])
      flush()
      expect(ctx().isCatchingUp()).toBe(false)
      ctx().finalizeOptimisticMessage("mine")
      flush()
      release()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      expect(await refresh(ctx, release)).toBe(false)
    })

    it("ignores a short socket gap and reports a long one", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      publishChatSocketConnected(true)
      const { ctx, release } = await openLive()
      // Time spent connected is not a gap.
      vi.setSystemTime(Date.now() + 10 * 60 * 1000)
      publishChatSocketConnected(false)
      flush()
      vi.setSystemTime(Date.now() + 5 * 1000)
      expect(await refresh(ctx, release)).toBe(false)
      vi.setSystemTime(Date.now() + 60 * 1000)
      expect(await refresh(ctx, release)).toBe(true)
      expect(await refresh(ctx, release)).toBe(false)
    })

    it("reports the next conversation again after a switch", async () => {
      const [thread, setThread] = createSignal<string | null>(null)
      activeThreadIdAccessor = thread
      const { ctx, release } = await openLive()
      setThread("other")
      flush()
      await waitFor(() => expect(ctx().isFetching()).toBe(true))
      expect(ctx().isCatchingUp()).toBe(true)
      release()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
    })

    it("stays quiet when a turn ends while the opening read is still running", async () => {
      cachedHead(Date.now() - 60 * 60 * 1000)
      const release = holdReads()
      const ctx = renderProvider()
      await waitFor(() => expect(ctx().isCatchingUp()).toBe(true))
      const identity = { streamID: "s1", turnID: "t1" }
      ctx().startRemoteStream("main", "hi", "", identity)
      flush()
      expect(ctx().isCatchingUp()).toBe(false)
      ctx().clearRemoteStream("main", "", identity)
      flush()
      expect(ctx().hasActivePendingMessage()).toBe(false)
      expect(ctx().isFetching()).toBe(true)
      expect(ctx().isCatchingUp()).toBe(false)
      release()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
    })

    it("does not lend one conversation's freshness to the next", async () => {
      const [thread, setThread] = createSignal<string | null>(null)
      activeThreadIdAccessor = thread
      const other = ["conversations", "user-1", "", "other"]
      const { ctx, release } = await openLive()
      // Two minutes old: fresh enough to open without a request offline.
      queryClient.setQueryData(
        other,
        { pages: [{ items: [pair("old")], nextCursor: "" }], pageParams: [""] },
        { updatedAt: Date.now() - 2 * 60 * 1000 }
      )
      setThread("other")
      flush()
      await waitFor(() => expect(ctx().messages()[0]?.id).toBe("old"))
      expect(ctx().isFetching()).toBe(false)
      void queryClient.invalidateQueries({ queryKey: other })
      await waitFor(() => expect(ctx().isFetching()).toBe(true))
      expect(ctx().isCatchingUp()).toBe(true)
      release()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
    })

    it("reads the older cached pages alongside the head", async () => {
      const rows = (start: number) =>
        Array.from({ length: 5 }, (_, i) => pair(`p${start + i}`, start + i))
      queryClient.setQueryData(key, {
        pages: [0, 5, 10].map((start) => ({
          items: rows(start),
          nextCursor: String(start + 5),
        })),
        pageParams: ["", "5", "10"],
      })
      const cursors: (string | null)[] = []
      let releaseHead!: () => void
      const head = new Promise<void>((resolve) => {
        releaseHead = resolve
      })
      fetchMock.mockImplementation(async (url: () => string) => {
        const cursor = new URL(url(), "https://example.test").searchParams.get(
          "cursor"
        )
        cursors.push(cursor)
        if (!cursor) await head
        const start = Number(cursor ?? 0)
        return { items: rows(start), nextCursor: String(start + 5) }
      })
      const ctx = renderProvider()
      await waitFor(() =>
        expect([...cursors].sort()).toEqual(["10", "5", null])
      )
      expect(ctx().isFetching()).toBe(true)
      releaseHead()
      await waitFor(() => expect(ctx().isFetching()).toBe(false))
      // Each page was read once, and the pages still line up.
      expect(cursors).toHaveLength(3)
      const data = queryClient.getQueryData<{
        pages: { items: { id: string }[] }[]
      }>(key)
      expect(data?.pages.flatMap((p) => p.items.map((m) => m.id))).toEqual(
        Array.from({ length: 15 }, (_, i) => `p${i}`)
      )
    })
  })

  it("cancels a range refresh before a new local stream can be replaced", async () => {
    let newest = 0
    let resolveOlder: ((page: any) => void) | undefined
    let delayed = false
    let pendingSignal: AbortSignal | undefined
    const pair = (i: number) => ({
      id: `p${i}`,
      input: [],
      output: [],
      timestamp: new Date(1_800_000_000_000 - i * 1000),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    fetchMock.mockImplementation(
      async (
        url: () => string,
        _schema: unknown,
        options?: { signal?: AbortSignal }
      ) => {
        const cursor = new URL(url(), "https://example.test").searchParams.get(
          "cursor"
        )
        const start = cursor === null ? newest : Number(cursor)
        if (delayed && cursor !== null) {
          pendingSignal = options?.signal
          return await new Promise((resolve) => {
            resolveOlder = resolve
          })
        }
        return {
          items: Array.from({ length: 5 }, (_, i) => pair(start + i)),
          nextCursor: String(start + 5),
        }
      }
    )
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().messages().length).toBe(5))
    await ctx().fetchNextPage()
    await waitFor(() => expect(ctx().messages().length).toBe(10))
    newest = -1
    delayed = true
    const refreshing = ctx().refetch()
    await waitFor(() => expect(resolveOlder).toBeDefined())
    const pendingId = ctx().addOptimisticMessage([
      { type: "text", content: "New request" },
    ])
    flush()
    expect(pendingSignal?.aborted).toBe(true)
    resolveOlder!({ items: [], nextCursor: "" })
    await refreshing
    expect(
      ctx()
        .messages()
        .some((m) => m.id === pendingId)
    ).toBe(true)
    const cached = queryClient.getQueryData<{
      pages: { items: { id: string }[] }[]
    }>(["conversations", "user-1", "", "main"])
    expect(cached?.pages[0].items.some((m) => m.id === pendingId)).toBe(true)
  })

  it("recovers a persisted feed whose newest page was already evicted", async () => {
    const pair = (id: string) => ({
      id,
      input: [{ type: "text", content: id }],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    const key = ["conversations", "user-1", "", "main"]
    queryClient.setQueryData(key, {
      pages: [{ items: [pair("old-pair")], nextCursor: "" }],
      pageParams: ["evicted-head-cursor"],
    })
    flush()
    fetchMock.mockImplementation(async (url: () => string) => ({
      items: [pair(url().includes("cursor=") ? "old-pair" : "latest-pair")],
      nextCursor: "",
    }))
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().messages()[0]?.id).toBe("latest-pair"))
    expect(
      queryClient.getQueryData<{ pageParams: unknown[] }>(key)?.pageParams
    ).toEqual([""])
    await ctx().refetch()
    await waitFor(() => expect(ctx().messages()[0]?.id).toBe("latest-pair"))
  })

  it("keeps the latest messages after loading more than ten older pages and revisiting the thread", async () => {
    const [thread, setThread] = createSignal<string | null>(null)
    activeThreadIdAccessor = thread
    const pair = (index: number) => ({
      id: `pair-${index}`,
      input: [{ type: "text", content: `request ${index}` }],
      output: [{ type: "text", content: `reply ${index}` }],
      timestamp: new Date(1_800_000_000_000 - index * 60_000),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    fetchMock.mockImplementation(async (url: () => string) => {
      const params = new URL(url(), "https://example.test").searchParams
      if (params.has("session_id")) return { items: [], nextCursor: "" }
      const index = Number(params.get("cursor") || 0)
      return {
        items: [pair(index)],
        nextCursor: index < 11 ? String(index + 1) : "",
      }
    })
    const ctx = renderProvider()
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["pair-0"])
    )
    for (let index = 1; index <= 11; index++) {
      await ctx().fetchNextPage()
      await waitFor(() =>
        expect(
          ctx()
            .messages()
            .some((m) => m.id === `pair-${index}`)
        ).toBe(true)
      )
    }
    expect(
      ctx()
        .messages()
        .map((m) => m.id)
    ).toEqual(Array.from({ length: 12 }, (_, index) => `pair-${index}`))
    // A selected-thread refetch must still start at the newest cursor.
    await ctx().refetch()
    await waitFor(() => expect(ctx().messages()[0]?.id).toBe("pair-0"))
    setThread("other-thread")
    flush()
    await waitFor(() => expect(ctx().messages()).toEqual([]))
    setThread(null)
    flush()
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["pair-0"])
    )
  })

  describe("bounded history retention (DITTO-2802)", () => {
    const key = ["conversations", "user-1", "", "main"]
    const cachedPages = () =>
      queryClient.getQueryData<{ pages: unknown[] }>(key)?.pages.length ?? 0
    const pair = (index: number) => ({
      id: `pair-${index}`,
      input: [{ type: "text", content: `request ${index}` }],
      output: [{ type: "text", content: `reply ${index}` }],
      timestamp: new Date(1_800_000_000_000 - index * 60_000),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    /** Main pages one pair per cursor; returns the cursors it was asked for. */
    const serveMain = () => {
      const cursors: (string | null)[] = []
      fetchMock.mockImplementation(async (url: () => string) => {
        const params = new URL(url(), "https://example.test").searchParams
        if (params.has("session_id")) return { items: [], nextCursor: "" }
        cursors.push(params.get("cursor"))
        const index = Number(params.get("cursor") || 0)
        return { items: [pair(index)], nextCursor: String(index + 1) }
      })
      return cursors
    }
    const ids = (ctx: () => ConversationContext) =>
      ctx()
        .messages()
        .map((m) => m.id)
    const loadPages = async (ctx: () => ConversationContext, count: number) => {
      await waitFor(() => expect(ids(ctx)).toEqual(["pair-0"]))
      for (let index = 1; index < count; index++) {
        await ctx().fetchNextPage()
        await waitFor(() => expect(ids(ctx)).toContain(`pair-${index}`))
      }
      expect(cachedPages()).toBe(count)
    }

    it("keeps only the head page of a thread the reader left", async () => {
      const [thread, setThread] = createSignal<string | null>(null)
      activeThreadIdAccessor = thread
      const cursors = serveMain()
      const ctx = renderProvider()
      await loadPages(ctx, 6)

      setThread("other-thread")
      flush()
      await waitFor(() => expect(cachedPages()).toBe(1))
      setThread(null)
      flush()
      await waitFor(() => expect(ids(ctx)).toEqual(["pair-0"]))
      // Scrolling back pages on from the head's own cursor.
      cursors.length = 0
      await ctx().fetchNextPage()
      await waitFor(() => expect(ids(ctx)).toEqual(["pair-0", "pair-1"]))
      expect(cursors).toContain("1")
      expect(cursors.filter((cursor) => cursor && cursor !== "1")).toEqual([])
    })

    it("collapses history read far back once the reader returns", async () => {
      const cursors = serveMain()
      const ctx = renderProvider()
      await loadPages(ctx, 6)

      // At the latest message only the newest pair is on screen.
      expect(ctx().releaseScrolledHistory("pair-0")).toBe(true)
      flush()
      expect(ids(ctx)).toEqual(["pair-0", "pair-1"])
      expect(cachedPages()).toBe(2)
      expect(ctx().releaseScrolledHistory("pair-0")).toBe(false)
      cursors.length = 0
      await ctx().fetchNextPage()
      await waitFor(() => expect(ids(ctx)).toContain("pair-2"))
      expect(cursors).toEqual(["2"])
    })

    // Short rows can leave older pages on screen at the latest message, and
    // a feed that shrank to fit its viewport shows every row it has.
    it("never releases a row that is still on screen", async () => {
      serveMain()
      const ctx = renderProvider()
      await loadPages(ctx, 6)

      expect(ctx().releaseScrolledHistory("pair-5")).toBe(false)
      expect(ctx().releaseScrolledHistory("pending-unknown")).toBe(false)
      expect(cachedPages()).toBe(6)
      expect(ctx().releaseScrolledHistory("pair-3")).toBe(true)
      flush()
      expect(ids(ctx)).toEqual(["pair-0", "pair-1", "pair-2", "pair-3"])
      expect(cachedPages()).toBe(4)
    })

    it("keeps a short look back, and everything while a turn is in flight", async () => {
      serveMain()
      const ctx = renderProvider()
      await loadPages(ctx, 4)
      expect(ctx().releaseScrolledHistory("pair-0")).toBe(false)
      expect(cachedPages()).toBe(4)

      await ctx().fetchNextPage()
      await waitFor(() => expect(cachedPages()).toBe(5))
      const pendingId = ctx().addOptimisticMessage([
        { type: "text", content: "New request" },
      ])
      flush()
      expect(ctx().releaseBlocked()).toBe(true)
      expect(ctx().releaseScrolledHistory("pair-0")).toBe(false)
      expect(cachedPages()).toBe(5)
      expect(ids(ctx)).toContain(pendingId)
      expect(ids(ctx)).toContain("pair-4")
    })

    it("reports a release as blocked only while a fetch or turn is in flight", async () => {
      serveMain()
      const ctx = renderProvider()
      await loadPages(ctx, 6)
      expect(ctx().releaseBlocked()).toBe(false)
      const paging = ctx().fetchNextPage()
      flush()
      expect(ctx().releaseBlocked()).toBe(true)
      await paging
      await waitFor(() => expect(ctx().releaseBlocked()).toBe(false))
      expect(ctx().releaseScrolledHistory("pair-0")).toBe(true)
    })
  })

  it("keeps the focused composer mounted when the startup refetch settles", async () => {
    const key = ["conversations", "user-1", "", "main"]
    queryClient.setQueryData(
      key,
      { pages: [{ items: [], nextCursor: "older" }], pageParams: [""] },
      { updatedAt: 1 }
    )
    flush()
    const resolvers: Array<
      (response: { items: []; nextCursor: string }) => void
    > = []
    fetchMock.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve))
    )
    const fallback = vi.fn(() => <span>Loading shell</span>)
    const Harness = () => {
      const history = useConversationHistory()
      return (
        <div>
          <span data-testid="pagination">
            {String(history.hasNextPage())}/
            {String(history.hasUnrevealedPages())}
          </span>
          <textarea aria-label="Composer" />
        </div>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Loading fallback={fallback()}>
          <ConversationProvider>
            <Harness />
          </ConversationProvider>
        </Loading>
      </QueryClientProvider>
    ))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const textarea = view.getByRole("textbox")
    expect(view.getByTestId("pagination").textContent).toBe("true/false")
    textarea.focus()
    fallback.mockClear()

    for (const resolveFetch of resolvers) {
      resolveFetch({ items: [], nextCursor: "" })
    }

    await waitFor(() =>
      expect(view.getByTestId("pagination").textContent).toBe("false/false")
    )
    expect(fallback).not.toHaveBeenCalled()
    expect(view.getByRole("textbox")).toBe(textarea)
    expect(document.activeElement).toBe(textarea)
  })
})

// ditto-app#2636: opening or rehydrating a chat must never show another chat's
// messages, even for a frame, while its own first page is still in flight.
describe("thread rehydration never shows another thread's messages", () => {
  const pair = (id: string) => ({
    id,
    input: [{ type: "text", content: `request ${id}` }],
    output: [{ type: "text", content: `reply ${id}` }],
    timestamp: new Date(1_800_000_000_000),
    score: 0,
    vector_distance: 0,
    depth: 0,
  })
  const page = (ids: string[]) => ({ items: ids.map(pair), nextCursor: "" })
  const feedKey = (session: string) => ["conversations", "user-1", "", session]

  it.each([
    { unread: 1, byteCap: 20, expected: [6] },
    { unread: 500, byteCap: 20, expected: [20] },
    { unread: 1, byteCap: 4, expected: [6, 5] },
  ])(
    "refreshes through the cached boundary without a second read for acknowledgement ($unread unread, byte cap after $byteCap pairs)",
    async ({ unread, byteCap, expected }) => {
      activeThreadIdAccessor = () => "new-thread"
      const cached = ["a", "b", "c", "d", "e"]
      queryClient.setQueryData(
        feedKey("new-thread"),
        {
          pages: [page(cached)],
          pageParams: [""],
        },
        { updatedAt: 1 }
      )
      setSelectedReadState({
        sessionId: "new-thread",
        readToken: "seen-before-request",
        unread: true,
        unreadMessages: unread,
      })
      flush()
      const ids = ["arrival", ...cached]
      const reads: number[] = []
      fetchMock.mockImplementation(async (url: () => string) => {
        const params = new URL(url(), "https://example.test").searchParams
        const start = Number(params.get("cursor"))
        const limit = Number(params.get("limit"))
        reads.push(limit)
        const end = start + Math.min(limit, byteCap)
        return {
          ...page(ids.slice(start, end)),
          nextCursor: end < ids.length ? String(end) : "",
        }
      })
      const ctx = renderProvider()
      await waitFor(() =>
        expect(threadMocks.acknowledgeSelectedThreadRead).toHaveBeenCalledWith(
          "new-thread",
          "seen-before-request"
        )
      )
      expect(
        ctx()
          .messages()
          .map((item) => item.id)
      ).toEqual(ids)
      expect(ctx().isFetching()).toBe(false)
      expect(reads).toEqual(expected)
    }
  )

  it("keeps the oldest rendered row stable across unannounced arrivals", async () => {
    activeThreadIdAccessor = () => "new-thread"
    const ids = Array.from({ length: 40 }, (_, i) => "row-" + i)
    const reads: number[] = []
    fetchMock.mockImplementation(async (url: () => string) => {
      const params = new URL(url(), "https://example.test").searchParams
      // As the server does: a cursor is the last row already read, or none.
      const start = ids.indexOf(params.get("cursor") ?? "") + 1
      const limit = Number(params.get("limit"))
      reads.push(limit)
      return {
        ...page(ids.slice(start, start + limit)),
        nextCursor: ids[start + limit - 1],
      }
    })
    const ctx = renderProvider()
    const rendered = () =>
      ctx()
        .messages()
        .map((item) => item.id)
    await waitFor(() => expect(rendered()).toEqual(ids.slice(0, 1)))
    expect(await ctx().fetchNextPageIfIdle()).toBe(true)
    await waitFor(() => expect(rendered()).toEqual(ids.slice(0, 6)))
    for (let i = 1; i <= 6; i++) {
      ids.unshift("new-" + i)
      reads.length = 0
      await ctx().refetch()
      expect(rendered()).toEqual(ids.slice(0, 6 + i))
      // Only the first arrival moves the boundary the older page was read
      // ahead from, which costs one extra bounded read.
      expect(reads).toEqual(i === 1 ? [1, 5, 5, 1] : [i + 4, 1, 1])
    }
    expect(await ctx().fetchNextPageIfIdle()).toBe(true)
    await waitFor(() => expect(rendered()).toEqual(ids.slice(0, 17)))
    ids.unshift(...Array.from({ length: 9 }, (_, i) => "burst-" + i))
    reads.length = 0
    await ctx().refetch()
    expect(rendered()).toEqual(ids.slice(0, 26))
    expect(reads).toEqual([11, 1, 5, 9])
  })

  it("preserves the compact agent head and normal older page size on refresh", async () => {
    activeThreadIdAccessor = () => "new-thread"
    const reads: Array<[string | null, string | null]> = []
    fetchMock.mockImplementation(async (url: () => string) => {
      const params = new URL(url(), "https://example.test").searchParams
      const cursor = params.get("cursor")
      reads.push([cursor, params.get("limit")])
      return cursor
        ? page(["older"])
        : { ...page(["newest"]), nextCursor: "next" }
    })
    const ctx = renderProvider()
    const ids = () =>
      ctx()
        .messages()
        .map((m) => m.id)
    await waitFor(() => expect(ids()).toEqual(["newest"]))
    expect(reads).toEqual([[null, "1"]])
    expect(await ctx().fetchNextPageIfIdle()).toBe(true)
    await waitFor(() => expect(ids()).toEqual(["newest", "older"]))
    expect(reads[1]).toEqual(["next", "5"])
    await ctx().refetch()
    expect(reads[2]).toEqual([null, "1"])
    expect(reads[3]).toEqual(["next", "5"])
  })

  it.each([true, false])(
    "restores a second page on return only for viewport fill (underfill=%s)",
    async (underfill) => {
      const [thread, setThread] = createSignal<string | null>("new-thread")
      activeThreadIdAccessor = thread
      fetchMock.mockImplementation(async (url: () => string) => {
        const params = new URL(url(), "https://example.test").searchParams
        if (params.get("session_id") !== "new-thread") return page(["away"])
        return params.has("cursor")
          ? page(["older"])
          : { ...page(["head"]), nextCursor: "next" }
      })
      const ctx = renderProvider()
      const ids = () =>
        ctx()
          .messages()
          .map((m) => m.id)
      await waitFor(() => expect(ids()).toEqual(["head"]))
      expect(await ctx().fetchNextPageIfIdle(underfill)).toBe(true)
      await waitFor(() => expect(ids()).toEqual(["head", "older"]))
      setThread("other")
      flush()
      await waitFor(() => expect(ids()).toEqual(["away"]))
      await new Promise((resolve) => setTimeout(resolve, 0))
      setThread("new-thread")
      flush()
      await waitFor(() =>
        expect(ids()).toEqual(underfill ? ["head", "older"] : ["head"])
      )
      expect(fetchMock).toHaveBeenCalledTimes(3)
    }
  )

  it("reopens a persisted saved-note head with its reply but no third page", async () => {
    const [thread, setThread] = createSignal<string | null>("other")
    activeThreadIdAccessor = thread
    fetchMock.mockResolvedValue(page(["away"]))
    const ctx = renderProvider()
    const ids = () =>
      ctx()
        .messages()
        .map((m) => m.id)
    await waitFor(() => expect(ids()).toEqual(["away"]))
    queryClient.setQueryData(feedKey("new-thread"), {
      pages: [
        {
          items: [{ ...pair("note"), agentSaved: true, output: [] }],
          nextCursor: "next",
        },
        { ...page(["reply"]), nextCursor: "more" },
        page(["old"]),
      ],
      pageParams: ["", "next", "more"],
    })
    setThread("new-thread")
    flush()
    await waitFor(() => expect(ids()).toEqual(["note", "reply"]))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  /** Serve the older thread at once; hold the new thread's first page. */
  const holdNewThread = () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    fetchMock.mockImplementation(async (url: () => string) => {
      const session =
        new URL(url(), "https://example.test").searchParams.get("session_id") ??
        "main"
      if (session === "new-thread") {
        await held
        return page(["new-1"])
      }
      return page(session === "main" ? ["main-1", "main-2"] : ["old-1"])
    })
    return () => release()
  }

  /** Record every committed value of messages() over a few macrotask turns. */
  const sample = async (ctx: () => ConversationContext, seen: string[]) => {
    for (let turn = 0; turn < 8; turn++) {
      flush()
      seen.push(
        ...ctx()
          .messages()
          .map((m) => m.id)
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  it.each([
    ["an older thread", "old-thread", ["old-1"]],
    ["Main", null, ["main-1", "main-2"]],
  ])(
    "switching from %s to an uncached thread shows none of its rows",
    async (_label, from, fromIds) => {
      const release = holdNewThread()
      const [thread, setThread] = createSignal<string | null>(from)
      activeThreadIdAccessor = thread
      const ctx = renderProvider()
      await waitFor(() =>
        expect(
          ctx()
            .messages()
            .map((m) => m.id)
        ).toEqual(fromIds)
      )
      // Solid 2 commits the write on flush; sample() flushes before each read.
      setThread("new-thread")
      const seen: string[] = []
      await sample(ctx, seen)
      expect(seen).toEqual([])
      release()
      await waitFor(() =>
        expect(
          ctx()
            .messages()
            .map((m) => m.id)
        ).toEqual(["new-1"])
      )
    }
  )

  it("a cold start on a new thread ignores a restored cache of other threads", async () => {
    // What a relaunch rehydrates from IndexedDB: the threads seen last time,
    // but not the one the user just created.
    queryClient.setQueryData(
      feedKey("old-thread"),
      { pages: [page(["old-1"])], pageParams: [""] },
      { updatedAt: Date.now() }
    )
    queryClient.setQueryData(
      feedKey("main"),
      { pages: [page(["main-1", "main-2"])], pageParams: [""] },
      { updatedAt: Date.now() }
    )
    const release = holdNewThread()
    // The launch route restores the new thread right after the first paint.
    const [thread, setThread] = createSignal<string | null>(null)
    activeThreadIdAccessor = thread
    const ctx = renderProvider()
    const seen: string[] = []
    flush()
    setThread("new-thread")
    await sample(ctx, seen)
    expect(seen.filter((id) => id === "old-1")).toEqual([])
    expect(seen.filter((id) => id.startsWith("main-"))).toEqual([])
    release()
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["new-1"])
    )
  })
})

describe("personal Main emptiness", () => {
  const memory = {
    id: "pair-1",
    prompt: "hello",
    response: "hi",
    timestamp: "2026-09-27T12:00:00Z",
  }
  beforeEach(() => setPersonalMainIsEmpty(false))

  it("reports an unused Main only after its own feed settles empty", async () => {
    let resolveFetch!: (page: { items: []; nextCursor: string }) => void
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )
    renderProvider()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(personalMainIsEmpty()).toBe(false)
    resolveFetch({ items: [], nextCursor: "" })
    await waitFor(() => expect(personalMainIsEmpty()).toBe(true))
  })

  it.each([
    ["saved history", { items: [memory], nextCursor: "" }],
    ["an older page", { items: [], nextCursor: "older" }],
  ])("keeps a Main with %s non-empty", async (_label, page) => {
    fetchMock.mockResolvedValue(page)
    renderProvider()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        queryClient.getQueryState(["conversations", "user-1", "", "main"])
          ?.status
      ).toBe("success")
    )
    expect(personalMainIsEmpty()).toBe(false)
  })

  it("does not speak for Main while a child thread is open", async () => {
    activeThreadIdAccessor = () => "child-thread"
    renderProvider()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        queryClient.getQueryState([
          "conversations",
          "user-1",
          "",
          "child-thread",
        ])?.status
      ).toBe("success")
    )
    expect(personalMainIsEmpty()).toBe(false)
  })
})

describe("selected read acknowledgement", () => {
  it("acknowledges implicit Main when metadata arrives after the body", async () => {
    renderProvider()

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    setSelectedReadState({
      sessionId: "main",
      readToken: "main-read-token",
      unread: true,
      unreadMessages: 1,
    })
    flush()

    await waitFor(() =>
      expect(threadMocks.acknowledgeSelectedThreadRead).toHaveBeenCalledWith(
        "main",
        "main-read-token"
      )
    )
  })

  it("waits for a selected body fetch before acknowledging a newer read token", async () => {
    activeThreadIdAccessor = () => "thread-a"
    queryClient.setQueryData(["conversations", "user-1", "", "thread-a"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    flush()
    const resolvers: Array<(value: { items: []; nextCursor: "" }) => void> = []
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(
            resolve as (value: { items: []; nextCursor: "" }) => void
          )
        })
    )
    renderProvider()

    await waitFor(() => expect(resolvers).toHaveLength(1))
    resolvers[0]?.({ items: [], nextCursor: "" })

    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-t2",
      unread: true,
      unreadMessages: 1,
    })
    flush()

    await waitFor(() => expect(resolvers).toHaveLength(2))
    expect(threadMocks.acknowledgeSelectedThreadRead).not.toHaveBeenCalled()

    resolvers[1]?.({ items: [], nextCursor: "" })

    await waitFor(() =>
      expect(threadMocks.acknowledgeSelectedThreadRead).toHaveBeenCalledWith(
        "thread-a",
        "token-t2"
      )
    )
  })

  it("does not acknowledge an older token when metadata advances during the body fetch", async () => {
    activeThreadIdAccessor = () => "thread-a"
    queryClient.setQueryData(["conversations", "user-1", "", "thread-a"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    flush()
    const resolvers: Array<(value: { items: []; nextCursor: "" }) => void> = []
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(
            resolve as (value: { items: []; nextCursor: "" }) => void
          )
        })
    )
    renderProvider()

    await waitFor(() => expect(resolvers).toHaveLength(1))
    resolvers[0]?.({ items: [], nextCursor: "" })

    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-t2",
      unread: true,
      unreadMessages: 1,
    })
    flush()
    await waitFor(() => expect(resolvers).toHaveLength(2))

    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-t3",
      unread: true,
      unreadMessages: 2,
    })
    flush()
    resolvers[1]?.({ items: [], nextCursor: "" })

    await waitFor(() => expect(resolvers).toHaveLength(3))
    expect(threadMocks.acknowledgeSelectedThreadRead).not.toHaveBeenCalledWith(
      "thread-a",
      "token-t2"
    )

    resolvers[2]?.({ items: [], nextCursor: "" })

    await waitFor(() =>
      expect(threadMocks.acknowledgeSelectedThreadRead).toHaveBeenCalledWith(
        "thread-a",
        "token-t3"
      )
    )
  })

  it("does not loop retries or acknowledge while selected body refetch keeps failing", async () => {
    activeThreadIdAccessor = () => "thread-a"
    queryClient.setQueryData(["conversations", "user-1", "", "thread-a"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    flush()
    let calls = 0
    fetchMock.mockImplementation(() => {
      calls += 1
      if (calls === 1) return Promise.resolve({ items: [], nextCursor: "" })
      return Promise.reject(new Error("network down"))
    })
    renderProvider()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-t2",
      unread: true,
      unreadMessages: 1,
    })
    flush()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    await Promise.resolve()

    expect(threadMocks.acknowledgeSelectedThreadRead).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("acknowledges the same token after a failed selected body refetch later recovers", async () => {
    activeThreadIdAccessor = () => "thread-a"
    queryClient.setQueryData(["conversations", "user-1", "", "thread-a"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    flush()
    let calls = 0
    fetchMock.mockImplementation(() => {
      calls += 1
      if (calls === 1) return Promise.resolve({ items: [], nextCursor: "" })
      if (calls === 2) return Promise.reject(new Error("network down"))
      return Promise.resolve({ items: [], nextCursor: "" })
    })
    renderProvider()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-t2",
      unread: true,
      unreadMessages: 1,
    })
    flush()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(threadMocks.acknowledgeSelectedThreadRead).not.toHaveBeenCalled()

    await queryClient.refetchQueries({
      queryKey: ["conversations", "user-1", "", "thread-a"],
    })

    await waitFor(() =>
      expect(threadMocks.acknowledgeSelectedThreadRead).toHaveBeenCalledWith(
        "thread-a",
        "token-t2"
      )
    )
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it("retries body proof and acknowledges after switching away during an in-flight proof refetch", async () => {
    const [active, setActive] = createSignal<string | null>("thread-a")
    activeThreadIdAccessor = active
    queryClient.setQueryData(["conversations", "user-1", "", "thread-a"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    queryClient.setQueryData(["conversations", "user-1", "", "thread-b"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    flush()
    const resolvers: Array<(value: { items: []; nextCursor: "" }) => void> = []
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(
            resolve as (value: { items: []; nextCursor: "" }) => void
          )
        })
    )
    renderProvider()

    await waitFor(() => expect(resolvers).toHaveLength(1))
    resolvers[0]?.({ items: [], nextCursor: "" })

    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-a1",
      unread: true,
      unreadMessages: 1,
    })
    flush()

    // Proof refetch for thread-a starts.
    await waitFor(() => expect(resolvers).toHaveLength(2))

    // User clicks another agent before the proof refetch resolves.
    setActive("thread-b")
    setSelectedReadState(null)
    flush()
    // Let thread-a's in-flight proof refetch settle while away on thread-b.
    resolvers[1]?.({ items: [], nextCursor: "" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Resolve any fetch started for thread-b if triggered.
    while (resolvers.length > 2) {
      resolvers.pop()?.({ items: [], nextCursor: "" })
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(threadMocks.acknowledgeSelectedThreadRead).not.toHaveBeenCalled()

    // Returning to thread-a with the same unread token must retry proof and ack.
    const callsBeforeReturn = fetchMock.mock.calls.length
    setActive("thread-a")
    setSelectedReadState({
      sessionId: "thread-a",
      readToken: "token-a1",
      unread: true,
      unreadMessages: 1,
    })
    flush()

    await waitFor(() =>
      expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeReturn)
    )
    resolvers.at(-1)?.({ items: [], nextCursor: "" })

    await waitFor(() =>
      expect(threadMocks.acknowledgeSelectedThreadRead).toHaveBeenCalledWith(
        "thread-a",
        "token-a1"
      )
    )
  })
})

describe("memory deletion cache scope", () => {
  it("removes a deleted pair from every thread in the event graph only", () => {
    renderProvider()
    const deletedPair = {
      id: "pair-delete",
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    }
    const retainedPair = { ...deletedPair, id: "pair-retained" }
    const pages = (items: (typeof deletedPair)[]) => ({
      pages: [{ items, nextCursor: "" }],
      pageParams: [""],
    })

    queryClient.setQueryData(
      ["conversations", "user-1", "app_company", "thread-a"],
      pages([deletedPair, retainedPair])
    )
    flush()
    queryClient.setQueryData(
      ["conversations", "user-1", "app_company", "thread-b"],
      pages([deletedPair])
    )
    flush()
    queryClient.setQueryData(
      ["conversations", "user-1", "app_other", "thread-a"],
      pages([deletedPair])
    )
    flush()

    memoryEventMock.handler?.(
      new CustomEvent("memoryUpdated", {
        detail: {
          memoryId: "pair-delete",
          action: "deleted",
          kgID: "app_company",
        },
      })
    )

    expect(
      queryClient
        .getQueryData<ReturnType<typeof pages>>([
          "conversations",
          "user-1",
          "app_company",
          "thread-a",
        ])
        ?.pages[0]?.items.map((item) => item.id)
    ).toEqual(["pair-retained"])
    expect(
      queryClient.getQueryData<ReturnType<typeof pages>>([
        "conversations",
        "user-1",
        "app_company",
        "thread-b",
      ])?.pages[0]?.items
    ).toEqual([])
    expect(
      queryClient
        .getQueryData<ReturnType<typeof pages>>([
          "conversations",
          "user-1",
          "app_other",
          "thread-a",
        ])
        ?.pages[0]?.items.map((item) => item.id)
    ).toEqual(["pair-delete"])
  })

  // Prod, 2026-11-24: a pair deleted (202) while the reader was scrolling up
  // stayed in the feed; deleting it again answered 404. An older-page fetch
  // writes back the pages it read when it STARTED, so a page in flight when
  // the delete lands puts the removed row back.
  it("keeps a deleted pair out of the feed when an in-flight page fetch lands", async () => {
    const pair = (id: string) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    let releaseOlderPage!: () => void
    fetchMock.mockImplementation(async (url: () => string) => {
      const cursor = new URL(url(), "https://example.test").searchParams.get(
        "cursor"
      )
      if (!cursor)
        return { items: [pair("newest"), pair("pair-delete")], nextCursor: "1" }
      await new Promise<void>((resolve) => {
        releaseOlderPage = resolve
      })
      return { items: [pair("older")], nextCursor: "" }
    })
    const ctx = renderProvider()
    await waitFor(() =>
      expect(
        ctx()
          .messages()
          .map((m) => m.id)
      ).toEqual(["newest", "pair-delete"])
    )

    const olderPage = ctx().fetchNextPage()
    await waitFor(() => expect(releaseOlderPage).toBeTypeOf("function"))
    memoryEventMock.handler?.(
      new CustomEvent("memoryUpdated", {
        detail: { memoryId: "pair-delete", action: "deleted" },
      })
    )
    flush()
    expect(
      ctx()
        .messages()
        .map((m) => m.id)
    ).toEqual(["newest"])

    releaseOlderPage()
    await olderPage
    await waitFor(() => expect(ctx().isFetching()).toBe(false))
    flush()
    expect(
      ctx()
        .messages()
        .map((m) => m.id)
    ).toEqual(["newest", "older"])
  })

  // After a reload the stored tombstone must hide the pair before any new
  // delete happens: the server may not have finished removing it.
  it("hides a pair deleted before a reload as soon as the feed loads", async () => {
    localStorage.setItem(
      "ditto:pending-message-deletes:user-1",
      JSON.stringify([
        {
          ids: ["pair-delete"],
          deleted: ["pair-delete"],
          createdAt: Date.now(),
        },
      ])
    )
    const pair = (id: string) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    fetchMock.mockResolvedValue({
      items: [pair("newest"), pair("pair-delete")],
      nextCursor: "",
    })
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().isFetching()).toBe(false))
    flush()
    expect(
      ctx()
        .messages()
        .map((m) => m.id)
    ).toEqual(["newest"])
  })

  // The delete endpoint answers 202 and removes the pair afterwards, so a
  // refresh right after the delete can still return it.
  it("keeps a deleted pair out of the feed when a refresh returns it again", async () => {
    const pair = (id: string) => ({
      id,
      input: [],
      output: [],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    fetchMock.mockResolvedValue({
      items: [pair("newest"), pair("pair-delete")],
      nextCursor: "",
    })
    const ctx = renderProvider()
    await waitFor(() => expect(ctx().messages()).toHaveLength(2))

    memoryEventMock.handler?.(
      new CustomEvent("memoryUpdated", {
        detail: { memoryId: "pair-delete", action: "deleted" },
      })
    )
    await queryClient.refetchQueries({ queryKey: ["conversations"] })
    flush()
    expect(
      ctx()
        .messages()
        .map((m) => m.id)
    ).toEqual(["newest"])
  })
})

describe("remote stream ingestion", () => {
  it("shows a confirmed command turn before streaming without duplicating it", async () => {
    const get = renderProvider()
    const input = [{ type: "text" as const, content: "Command question" }]

    const pendingId = get().addCommandMessage(input, "main", "turn-command-1")

    expect(pendingId).toBe("remote-turn-command-1")
    await waitFor(() => {
      expect(
        get()
          .messages()
          .filter((message) => message.id === pendingId)
      ).toEqual([
        expect.objectContaining({
          id: pendingId,
          input,
          output: [],
        }),
      ])
    })

    get().startRemoteStream("main", "Command question", "", {
      turnID: "turn-command-1",
    })
    flush()

    expect(
      get()
        .messages()
        .filter((message) => message.id === pendingId)
    ).toHaveLength(1)
    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingId)
    get().clearRemoteStream("main")
    flush()
  })

  // A dismiss answered after an account switch.
  it("discards a turn from the account it belongs to, not the one on screen", () => {
    const original = authMocks.user
    const get = renderProvider()
    const row = [{ type: "text" as const, content: "Question" }]
    const rows = (uid: string) =>
      (
        pendingCommandMessages.get(pendingCommandScopeKey(uid, "", "main")) ??
        []
      ).length
    try {
      for (const uid of ["user-1", "user-2"]) {
        authMocks.user = () => ({ uid })
        get().addCommandMessage(row, "main", "turn-shared")
        expect(rows(uid)).toBe(1)
      }
      get().discardCommandMessage("main", "", "turn-shared", "user-1")
      expect(rows("user-1")).toBe(0)
      expect(rows("user-2")).toBe(1)
    } finally {
      authMocks.user = original
      pendingCommandMessages.clear()
    }
  })

  describe("a message sent while Ditto is replying", () => {
    const reply = { streamID: "stream-1", turnID: "turn-1" }
    const startReply = (get: () => ConversationContext) => {
      get().startRemoteStream("main", "Look it up", "", reply)
      flush()
      get().appendRemoteStream("main", "Looking.", "", reply)
      flush()
    }
    const ids = (get: () => ConversationContext) =>
      get()
        .messages()
        .map((message) => message.id)
    const parts = (get: () => ConversationContext) =>
      (get().streamingAssistant()?.output ?? []).map((part) => [
        part.type,
        part.content,
      ])
    const joined = { id: "turn-2", clientMessageID: "cmid-2", content: "And B" }

    it("moves from its own row into the reply, once", async () => {
      const get = renderProvider()
      startReply(get)
      get().addCommandMessage(
        [{ type: "text", content: "And B" }],
        "main",
        "turn-2"
      )
      await waitFor(() => expect(ids(get)).toContain("remote-turn-2"))

      get().addRemoteUserMessage("main", joined, "", reply)
      // The queue row says the same thing.
      get().addRemoteUserMessage("main", joined, "", { turnID: "turn-1" })
      get().appendRemoteStream("main", "Both done.", "", reply)
      flush()

      expect(parts(get)).toEqual([
        ["text", "Looking."],
        ["user_message", "And B"],
        ["text", "Both done."],
      ])
      expect(ids(get)).toEqual(["remote-turn-1"])
    })

    it("never shows twice when it joins before its send is acknowledged", async () => {
      const get = renderProvider()
      startReply(get)
      const input = [{ type: "text" as const, content: "And B" }]
      get().addSendingCommandMessage(input, "main", "cmid-2")
      await waitFor(() => expect(ids(get)).toContain("sending-cmid-2"))

      get().addRemoteUserMessage("main", joined, "", reply)
      flush()
      expect(ids(get)).toEqual(["remote-turn-1"])
      get().addCommandMessage(input, "main", "turn-2", {}, "cmid-2")
      flush()
      expect(ids(get)).toEqual(["remote-turn-1"])
    })

    it("gets its row back when it runs as its own turn after all", async () => {
      const get = renderProvider()
      startReply(get)
      get().addCommandMessage(
        [{ type: "text", content: "And B" }],
        "main",
        "turn-2"
      )
      get().addRemoteUserMessage("main", joined, "", reply)
      flush()
      expect(ids(get)).not.toContain("remote-turn-2")
      get().releaseJoinedMessage("turn-2")
      flush()
      expect(ids(get)).toContain("remote-turn-2")
    })

    it("keeps its row when this device has no such reply on screen", async () => {
      const get = renderProvider()
      get().addCommandMessage(
        [{ type: "text", content: "And B" }],
        "main",
        "turn-2"
      )
      get().addRemoteUserMessage("main", joined, "", reply)
      flush()
      await waitFor(() => expect(ids(get)).toContain("remote-turn-2"))
    })

    it("drops its row once a saved reply holds it", async () => {
      const get = renderProvider()
      get().addCommandMessage(
        [{ type: "text", content: "And B" }],
        "main",
        "turn-2"
      )
      queryClient.setQueryData(["conversations", "user-1", "", "main"], {
        pages: [
          {
            items: [
              {
                id: "pair-1",
                input: [{ type: "text", content: "Look it up" }],
                output: [
                  {
                    type: "user_message",
                    messageId: "turn-2",
                    content: "And B",
                  },
                  { type: "text", content: "Both done." },
                ],
                timestamp: new Date(),
                score: 0,
                vector_distance: 0,
                depth: 0,
              },
            ],
            nextCursor: "",
          },
        ],
        pageParams: [""],
      })
      flush()
      await waitFor(() => expect(ids(get)).toEqual(["pair-1"]))
    })
  })

  it("draws a command send at send and renames that row on its acknowledgement", async () => {
    const get = renderProvider()
    const input = [{ type: "text" as const, content: "Draw me now" }]

    const sendingId = get().addSendingCommandMessage(input, "main", "cmid-1")
    expect(sendingId).toBe("sending-cmid-1")
    await waitFor(() => {
      expect(get().messages()[0]).toMatchObject({ id: sendingId, input })
    })

    const pendingId = get().addCommandMessage(
      input,
      "main",
      "turn-cmid-1",
      {},
      "cmid-1"
    )
    flush()
    expect(pendingId).toBe("remote-turn-cmid-1")
    const ids = get()
      .messages()
      .map((message) => message.id)
    expect(ids.filter((id) => id === pendingId)).toHaveLength(1)
    expect(ids).not.toContain(sendingId)
    // The renamed row keeps the key it was first drawn with.
    expect(messageRenderKey(pendingId)).toBe(sendingId)
    expect(get().messages()[0]).toMatchObject({ id: pendingId, input })
  })

  it("removes a sending row whose send never reached the server", async () => {
    const get = renderProvider()
    const input = [{ type: "text" as const, content: "Never acked" }]
    get().addSendingCommandMessage(input, "main", "cmid-2")
    await waitFor(() => {
      expect(get().messages()[0]?.id).toBe("sending-cmid-2")
    })
    get().discardSendingCommandMessage("main", "", "cmid-2")
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === "sending-cmid-2")
    ).toBe(false)
  })

  it("keeps a confirmed command row across a provider remount", async () => {
    const getBeforeRemount = renderProvider()
    const input = [{ type: "text" as const, content: "Survive remount" }]
    const pendingId = getBeforeRemount().addCommandMessage(
      input,
      "main",
      "turn-remount-1"
    )

    queryClient.clear()
    cleanup()

    const getAfterRemount = renderProvider()
    await waitFor(() => {
      expect(
        getAfterRemount()
          .messages()
          .filter((message) => message.id === pendingId)
      ).toEqual([
        expect.objectContaining({
          id: pendingId,
          input,
        }),
      ])
    })

    getAfterRemount().startRemoteStream("main", "Survive remount", "", {
      turnID: "turn-remount-1",
    })
    flush()
    getAfterRemount().clearRemoteStream("main")
  })

  it("keeps a confirmed command row when its stream ends without a durable pair", async () => {
    const get = renderProvider()
    const input = [{ type: "text" as const, content: "Keep failed send" }]
    const pendingId = get().addCommandMessage(
      input,
      "main",
      "turn-without-pair"
    )

    get().startRemoteStream("main", "Keep failed send", "", {
      turnID: "turn-without-pair",
    })
    flush()
    get().appendRemoteStream("main", "Partial reply", "", {
      turnID: "turn-without-pair",
    })
    flush()
    get().finishRemoteStream("main", "", "", {
      turnID: "turn-without-pair",
    })
    flush()

    expect(get().streamingAssistant()).toBeNull()
    await waitFor(() => {
      expect(
        get()
          .messages()
          .filter((message) => message.id === pendingId)
      ).toEqual([
        expect.objectContaining({
          id: pendingId,
          input,
          output: [{ type: "text", content: "Partial reply" }],
        }),
      ])
    })
  })

  // A turn that paused for approval and finished while this device was
  // backgrounded: pair.created/stream.done never arrived and the reconnect
  // answered resume.miss. The queue row's resultPairID is the only receipt.
  it("renames a stuck command row to the pair its queue row names", async () => {
    const get = renderProvider()
    const input = [{ type: "text" as const, content: "A long dictated plan" }]
    const turn = { turnID: "turn-paused-1" }
    const pendingId = get().addCommandMessage(input, "main", turn.turnID)
    get().startRemoteStream("main", "A long dictated plan", "", turn)
    flush()
    get().clearRemoteStream("main")
    flush()
    expect(get().messages()[0]?.id).toBe(pendingId)

    get().adoptQueuedTurnPair("main", "", turn.turnID, "pair-paused-1")
    flush()

    await waitFor(() => {
      const ids = get()
        .messages()
        .map((message) => message.id)
      expect(ids).toContain("pair-paused-1")
      expect(ids).not.toContain(pendingId)
    })
    // Idempotent: the queue link is re-reported on every queue revision.
    get().adoptQueuedTurnPair("main", "", turn.turnID, "pair-paused-1")
    flush()
    expect(
      get()
        .messages()
        .filter((message) => message.id === "pair-paused-1")
    ).toHaveLength(1)
  })

  it("finishes a still-open slot when the queue row names its pair", async () => {
    const get = renderProvider()
    const turn = { turnID: "turn-open-1" }
    const pendingId = get().addCommandMessage(
      [{ type: "text" as const, content: "Question" }],
      "main",
      turn.turnID
    )
    get().startRemoteStream("main", "Question", "", turn)
    flush()
    get().appendRemoteStream("main", "Answer", "", turn)
    flush()

    get().adoptQueuedTurnPair("main", "", turn.turnID, "pair-open-1")
    flush()

    expect(get().streamingAssistant()).toBeNull()
    await waitFor(() => {
      const ids = get()
        .messages()
        .map((message) => message.id)
      expect(ids).toContain("pair-open-1")
      expect(ids).not.toContain(pendingId)
    })
  })

  it("ignores a queue link for a turn this device has no row for", () => {
    const get = renderProvider()
    get().adoptQueuedTurnPair("main", "", "turn-elsewhere", "pair-elsewhere")
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === "pair-elsewhere")
    ).toBe(false)
  })

  it("keeps an older stuck command row behind a newer active turn and reconciles it without duplicating the durable pair", async () => {
    const get = renderProvider()
    const queryKey = ["conversations", "user-1", "", "main"]
    const turn1Input = [{ type: "text" as const, content: "Check Dennis DM" }]
    const turn2Input = [{ type: "text" as const, content: "Send a T3 task" }]

    const nowSpy = vi.spyOn(Date, "now")
    try {
      nowSpy.mockReturnValue(1_700_000_001_000)
      const turn1RowId = get().addCommandMessage(turn1Input, "main", "turn-1")
      get().startRemoteStream("main", "Check Dennis DM", "", {
        streamID: "stream-1",
        turnID: "turn-1",
      })
      flush()
      get().addRemoteSeedMemories(
        "main",
        { memories: [{ pairID: "seed-dennis", prompt: "Dennis context" }] },
        "",
        { streamID: "stream-1", turnID: "turn-1" }
      )
      flush()

      // Reconnect answers resume.miss: slot clears, leaving remote-turn-1 in
      // pendingCommandMessages with only seed_memories while REST loads pair-1.
      get().clearRemoteStream("main", "", {
        streamID: "stream-1",
        turnID: "turn-1",
      })
      flush()
      queryClient.setQueryData(queryKey, {
        pages: [
          {
            items: [
              {
                id: "pair-1",
                input: turn1Input,
                output: [{ type: "text", content: "Checked all three." }],
                timestamp: new Date(1_700_000_002_000),
                score: 0,
                vector_distance: 0,
                depth: 0,
              },
            ],
            nextCursor: "",
          },
        ],
        pageParams: [""],
      })
      flush()

      // User sends turn 2 while remote-turn-1 is still waiting for its queue receipt.
      nowSpy.mockReturnValue(1_700_000_010_000)
      const turn2RowId = get().addCommandMessage(turn2Input, "main", "turn-2")
      get().startRemoteStream("main", "Send a T3 task", "", {
        streamID: "stream-2",
        turnID: "turn-2",
      })
      flush()

      // Even before adoption, the older uncached remote-turn-1 must never jump
      // ahead of the newer active remote-turn-2 (newest-first feed order).
      const beforeIds = get()
        .messages()
        .map((message) => message.id)
      expect(beforeIds.indexOf(turn2RowId)).toBeLessThan(
        beforeIds.indexOf(turn1RowId)
      )

      // Queue snapshot delivers turn-1 -> pair-1: remote-turn-1 settles cleanly,
      // durable pair-1 keeps its full reply, and turn-2 stays active.
      get().adoptQueuedTurnPair("main", "", "turn-1", "pair-1")
      flush()

      await waitFor(() => {
        const current = get().messages()
        expect(current.map((message) => message.id)).toEqual([
          turn2RowId,
          "pair-1",
        ])
        expect(current[1]?.output).toEqual([
          { type: "text", content: "Checked all three." },
        ])
      })
      expect(get().streamingAssistant()?.pendingMessageId).toBe(turn2RowId)
    } finally {
      nowSpy.mockRestore()
    }
  })

  // DITTO-4881: a turn stopped before any text is never saved, so only this
  // device holds its row; later turns must still follow it.
  it.each([
    { name: "matching clocks", serverOffsetMs: 0 },
    { name: "a server clock five minutes behind", serverOffsetMs: -300_000 },
    { name: "a server clock five minutes ahead", serverOffsetMs: 300_000 },
  ])(
    "keeps stopped turns above the turns sent after them with $name",
    async ({ serverOffsetMs }) => {
      let now = 1_700_000_000_000
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now)
      const queryKey = ["conversations", "user-1", "", "main"]
      const saved: Array<Record<string, unknown>> = [
        {
          id: "pair-before",
          input: [{ type: "text", content: "Before" }],
          output: [{ type: "text", content: "Earlier reply" }],
          timestamp: new Date(now - 60_000 + serverOffsetMs),
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ]
      const refetch = () => {
        queryClient.setQueryData(queryKey, {
          pages: [{ items: [...saved], nextCursor: "" }],
          pageParams: [""],
        })
        flush()
      }
      const send = (get: () => ConversationContext, turnID: string) => {
        now += 10_000
        const input = [{ type: "text" as const, content: turnID }]
        get().addCommandMessage(input, "main", turnID)
        get().startRemoteStream("main", turnID, "", {
          streamID: `stream-${turnID}`,
          turnID,
        })
        flush()
        const startedAt = now
        now += 1_000
        return startedAt
      }
      const stop = (get: () => ConversationContext, turnID: string) => {
        send(get, turnID)
        get().finishRemoteStream(
          "main",
          "",
          "",
          { streamID: `stream-${turnID}`, turnID },
          "_You stopped this response._"
        )
        flush()
        refetch()
      }
      const finish = async (
        get: () => ConversationContext,
        turnID: string,
        pairID: string
      ) => {
        const startedAt = send(get, turnID)
        const identity = { streamID: `stream-${turnID}`, turnID }
        get().appendRemoteStream("main", "Reply", "", identity)
        get().finishRemoteStream("main", pairID, "", identity)
        flush()
        await waitFor(() =>
          expect(
            get()
              .messages()
              .some((row) => row.id === pairID)
          ).toBe(true)
        )
        saved.unshift({
          id: pairID,
          input: [{ type: "text", content: turnID }],
          output: [{ type: "text", content: "Reply" }],
          timestamp: new Date(startedAt + 500 + serverOffsetMs),
          score: 0,
          vector_distance: 0,
          depth: 0,
        })
        refetch()
      }
      // What the feed draws, oldest first.
      const drawn = (get: () => ConversationContext) =>
        buildChatTimeline([...get().messages()].reverse(), []).flatMap(
          (entry) => (entry.kind === "memory" ? [entry.message.id] : [])
        )

      try {
        refetch()
        const get = renderProvider()
        flush()
        stop(get, "story")
        expect(get().messages()[0]?.id).toBe("remote-story")
        await finish(get, "story-again", "pair-story")
        stop(get, "birds-1")
        stop(get, "birds-2")
        await finish(get, "birds-again", "pair-birds")

        const expected = [
          "pair-before",
          "remote-story",
          "pair-story",
          "remote-birds-1",
          "remote-birds-2",
          "pair-birds",
        ]
        expect(drawn(get)).toEqual(expected)

        // A reload in the same tab reads the rows back from its storage.
        cleanup()
        resetPendingCommandMessagesForTesting(true)
        const reloaded = renderProvider()
        flush()
        expect(drawn(reloaded)).toEqual(expected)
      } finally {
        nowSpy.mockRestore()
      }
    }
  )

  it("preserves and refreshes a cached durable pair when adoptQueuedTurnPair settles an open partial slot", async () => {
    const input = [{ type: "text" as const, content: "Long question" }]
    fetchMock.mockResolvedValue({
      items: [
        {
          id: "pair-durable-1",
          input,
          output: [{ type: "text", content: "Complete durable reply" }],
          timestamp: new Date().toISOString(),
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ],
      nextCursor: "",
    })
    const get = renderProvider()
    const queryKey = ["conversations", "user-1", "", "main"]
    get().addCommandMessage(input, "main", "turn-partial-open")
    get().startRemoteStream("main", "Long question", "", {
      streamID: "stream-partial-open",
      turnID: "turn-partial-open",
    })
    flush()
    get().addRemoteSeedMemories(
      "main",
      { memories: [{ pairID: "seed-1", prompt: "Context" }] },
      "",
      { streamID: "stream-partial-open", turnID: "turn-partial-open" }
    )
    flush()

    // Cache holds a partial durable pair fetched mid-turn while the open slot
    // only saw seed_memories before backgrounding.
    queryClient.setQueryData(queryKey, {
      pages: [
        {
          items: [
            {
              id: "pair-durable-1",
              input,
              output: [{ type: "text", content: "Partial cached reply" }],
              timestamp: new Date(),
              score: 0,
              vector_distance: 0,
              depth: 0,
            },
          ],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })
    flush()

    get().adoptQueuedTurnPair("main", "", "turn-partial-open", "pair-durable-1")
    flush()

    expect(get().streamingAssistant()).toBeNull()
    await waitFor(() => {
      const current = get().messages()
      expect(current).toHaveLength(1)
      expect(current[0]?.id).toBe("pair-durable-1")
      expect(current[0]?.output).toEqual([
        { type: "text", content: "Complete durable reply" },
      ])
    })
  })

  it("does not clear or finish a different live Router stream when adopting a queued turn's pair", async () => {
    const get = renderProvider()
    const queuedInput = [{ type: "text" as const, content: "Queued prompt" }]
    get().addCommandMessage(queuedInput, "main", "queue-turn-1")
    get().markCommandMessageRunning("main", "", "queue-turn-1")
    // Router stream adopts queue-turn-1 under its own distinct remoteTurnID.
    get().startRemoteStream("main", "Harness prompt", "", {
      streamID: "router-stream-2",
      turnID: "router-turn-2",
      sourceContext: "inference:claude-code",
    })
    flush()
    get().appendRemoteStream("main", "Live router output", "", {
      streamID: "router-stream-2",
      turnID: "router-turn-2",
    })
    flush()

    get().adoptQueuedTurnPair("main", "", "queue-turn-1", "pair-queued-1")
    flush()

    // Active Router stream must remain intact; only the queued command row finalizes.
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      "remote-router-turn-2"
    )
    expect(get().streamingAssistant()?.output).toEqual([
      { type: "text", content: "Live router output" },
    ])
    await waitFor(() => {
      const ids = get()
        .messages()
        .map((message) => message.id)
      expect(ids).toContain("remote-router-turn-2")
      expect(ids).toContain("pair-queued-1")
      expect(ids).not.toContain("remote-queue-turn-1")
    })
  })

  it("settles a retired remote stream when adoptQueuedTurnPair or resume.miss arrives", async () => {
    const get = renderProvider()
    // Turn 1 starts from another device (not in pendingCommandMessages).
    get().startRemoteStream("main", "Other device turn 1", "", {
      streamID: "stream-ret-1",
      turnID: "turn-ret-1",
    })
    flush()
    get().addRemoteSeedMemories(
      "main",
      { memories: [{ pairID: "seed-ret-1", prompt: "Ret context" }] },
      "",
      { streamID: "stream-ret-1", turnID: "turn-ret-1" }
    )
    flush()

    // Turn 2 starts and retires Turn 1 into retiredRemoteStreams.
    get().startRemoteStream("main", "Turn 2", "", {
      streamID: "stream-ret-2",
      turnID: "turn-ret-2",
    })
    flush()

    get().adoptQueuedTurnPair("main", "", "turn-ret-1", "pair-ret-1")
    flush()

    await waitFor(() => {
      const ids = get()
        .messages()
        .map((message) => message.id)
      expect(ids).toContain("pair-ret-1")
      expect(ids).toContain("remote-turn-ret-2")
      expect(ids).not.toContain("remote-turn-ret-1")
    })

    // Also verify clearRemoteStream (resume.miss) clears a retired stream
    // without touching the active successor slot.
    get().startRemoteStream("main", "Turn 3", "", {
      streamID: "stream-ret-3",
      turnID: "turn-ret-3",
    })
    flush()
    get().clearRemoteStream("main", "", {
      streamID: "stream-ret-2",
      turnID: "turn-ret-2",
    })
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === "remote-turn-ret-2")
    ).toBe(false)
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      "remote-turn-ret-3"
    )
  })

  it("keeps another device's errored stream as its row until the failed turn takes it over", async () => {
    const get = renderProvider()
    const turn = { turnID: "turn-remote-error" }
    get().startRemoteStream("main", "Their question", "", turn)
    flush()
    get().appendRemoteStream("main", "Partial reply", "", turn)
    flush()
    const rowId = "remote-turn-remote-error"
    expect(get().messages()[0]?.id).toBe(rowId)

    get().finishRemoteStream("main", "", "", turn, "The reply failed.")
    flush()

    // No frame without the row: it is still there, with what streamed and
    // the failure copy, once the slot has gone.
    expect(get().streamingAssistant()).toBeNull()
    expect(
      get()
        .messages()
        .filter((message) => message.id === rowId)
    ).toEqual([
      expect.objectContaining({
        id: rowId,
        output: [
          { type: "text", content: "Partial reply" },
          { type: "text", content: "The reply failed." },
        ],
      }),
    ])
    // Dismissing the failed turn forgets it.
    get().discardCommandMessage("main", "", "turn-remote-error")
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === rowId)
    ).toBe(false)
  })

  it("opens a live slot on start, appends deltas, and clears on terminal", async () => {
    const get = renderProvider()

    // start → a slot exists and renders through streamingAssistant()
    get().startRemoteStream("main", "Queued question")
    flush()
    expect(get().streamingAssistant()).not.toBeNull()
    expect(get().streamingAssistant()!.pendingMessageId).toMatch(/^remote-/)
    expect(get().isSessionStreaming("main")).toBe(true)
    expect(get().isAnySessionStreaming()).toBe(true)

    // Retrieval context arrives before reasoning/content on queued WS turns.
    const seedMemories = {
      memories: [{ pairID: "memory-1", preview: "Relevant memory" }],
    }
    get().addRemoteSeedMemories("main", seedMemories)
    flush()

    // Reasoning deltas render while the model thinks, then settle before text.
    get().appendRemoteReasoning("main", "Thinking")
    flush()
    get().appendRemoteReasoning("main", " aloud")
    flush()
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "seed_memories", content: JSON.stringify(seedMemories) },
      { type: "reasoning", content: "Thinking aloud", isStreaming: true },
    ])
    get().completeRemoteReasoning("main")
    flush()

    // Content deltas append into a single text block (mirrors the local turn).
    get().appendRemoteStream("main", "Hello")
    flush()
    get().appendRemoteStream("main", " wor")
    flush()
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
    flush()
    // A replayed frame replaces the existing part instead of duplicating it.
    get().setRemoteTokenUsage("main", { ...usage, costCredits: 24 })
    flush()
    // A late delta that completes a word still belongs to the response body,
    // before terminal usage, rather than becoming a second Markdown block.
    get().appendRemoteStream("main", "ld!")
    flush()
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

    get().flagRemoteInputForAndroidModeration("main", {
      code: "moderation_blocked",
      blockedCategories: ["violence"],
    })
    flush()
    expect(
      get()
        .messages()
        .find((m) => m.id === pendingId)?.input?.[0]?.safety
    ).toMatchObject({
      flagged: true,
      explicit: true,
      blockedCategories: ["violence"],
      androidDisplayBlocked: true,
    })

    // terminal → slot cleared, no lingering ghost assistant
    get().clearRemoteStream("main")
    flush()
    expect(get().streamingAssistant()).toBeNull()
    expect(get().isSessionStreaming("main")).toBe(false)
    expect(get().isAnySessionStreaming()).toBe(false)
    expect(
      get()
        .messages()
        .some((m) => m.id === pendingId)
    ).toBe(false)
  })

  it("keeps recalled-memory events in arrival order with streamed activity", () => {
    const get = renderProvider()
    get().startRemoteStream("main", "Research this")
    flush()
    get().appendRemoteReasoning("main", "First thought")
    flush()
    get().completeRemoteReasoning("main")
    flush()
    const first = { memories: [{ pairID: "first", preview: "First source" }] }
    const second = {
      memories: [{ pairID: "second", preview: "Second source" }],
    }
    get().addRemoteSeedMemories("main", first)
    flush()
    get().appendRemoteReasoning("main", "Second thought")
    flush()
    get().addRemoteSeedMemories("main", second)
    flush()

    expect(
      get()
        .streamingAssistant()!
        .output.map((part) => part.content)
    ).toEqual([
      "First thought",
      JSON.stringify(first),
      "Second thought",
      JSON.stringify(second),
    ])
  })

  it("keeps the live browser closed for a remote turn this tab did not send", () => {
    // A scheduled turn, another device, or a stream replayed after the socket
    // reconnects must not undo the user's close or hand-back: the window would
    // pop back over the composer of an idle tab (soak, 2026-11-30).
    const get = renderProvider()
    autoOpenBrowser()
    flush()
    closeBrowser()
    flush()

    get().startRemoteStream("main", "Scheduled check-in")
    flush()
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(false)

    // The user's own next turn from this tab re-arms it.
    rearmBrowserAutoOpen()
    flush()
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)

    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
  })

  it.each([
    ["origin", { messageOrigin: "mcp" as const }],
    ["context", { sourceContext: "preview agent" }],
  ])("isolates remote starts with only %s metadata", async (_, identity) => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const clock = vi.spyOn(Date, "now").mockReturnValue(1792780000000)
    try {
      get().startRemoteStream("main", "First question", "", identity)
      flush()
      get().appendRemoteStream("main", "First answer", "", identity)
      flush()
      const firstID = get().streamingAssistant()!.pendingMessageId

      get().startRemoteStream("main", "Second question", "", identity)
      flush()
      const secondID = get().streamingAssistant()!.pendingMessageId
      expect(secondID).not.toBe(firstID)
      expect(get().streamingAssistant()!.output).toEqual([])
      get().appendRemoteStream("main", "Second answer", "", identity)
      flush()
      expect(get().streamingAssistant()!.output).toEqual([
        { type: "text", content: "Second answer" },
      ])

      expect(
        get()
          .messages()
          .find((message) => message.id === firstID)
      ).toMatchObject({
        input: [{ type: "text", content: "First question" }],
        output: [{ type: "text", content: "First answer" }],
        ...identity,
      })
      // The active answer is rendered separately by streamingAssistant above.
      expect(
        get()
          .messages()
          .find((message) => message.id === secondID)
      ).toMatchObject({
        input: [{ type: "text", content: "Second question" }],
        ...identity,
      })
    } finally {
      clock.mockRestore()
    }
  })

  it("does not re-arm on a repeated stream.start within one turn", () => {
    // `stream.start` repeats for the same turn; re-arming on every frame would
    // reopen a window the user just closed mid-run.
    const get = renderProvider()
    const identity = { turnID: "turn-1" }
    get().startRemoteStream("main", "Queued question", undefined, identity)
    flush()
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)

    closeBrowser()
    flush()
    get().startRemoteStream("main", "Queued question", undefined, identity)
    flush()
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(false)

    rearmBrowserAutoOpen()
    flush()
  })

  it("does not open the live browser for a turn on a thread you left", () => {
    // The viewed thread is "main" (mocked useThreads). A turn that belongs to
    // another thread must not throw the window over what the user is reading.
    const get = renderProvider()
    autoOpenBrowser()
    flush()
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()

    const session = {
      id: "s-1",
      viewUrl: "/api/v5/browser/sessions/s-1/view/",
      page: { title: "Ditto", url: "https://heyditto.ai" },
    }
    get().addOptimisticMessage(
      [{ type: "text", content: "browse for me" }],
      "some-other-thread"
    )
    flush()
    get().addToolResult({ id: "call-1", output: JSON.stringify(session) })
    flush()
    expect(browserOpen()).toBe(false)

    // The same result on the thread being viewed does open it.
    get().addOptimisticMessage([{ type: "text", content: "browse for me" }])
    flush()
    get().addToolResult({ id: "call-2", output: JSON.stringify(session) })
    flush()
    expect(browserOpen()).toBe(true)

    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
  })

  it("auto-opens the live browser immediately from remote WebSocket browser_session progress events", () => {
    const get = renderProvider()
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()

    const identity = { streamID: "stream-browser-1", turnID: "turn-browser-1" }
    const desktopSession = {
      id: "ditto-c-live-1",
      viewUrl: "/api/v5/browser/sessions/ditto-c-live-1/view/?ticket=abc",
      mode: "desktop" as const,
      page: { title: "Wikipedia", url: "https://en.wikipedia.org" },
    }

    // Ignore events from another thread even when that thread is streaming.
    get().startRemoteStream("other-thread", "open page", "", {
      streamID: "stream-other",
      turnID: "turn-other",
    })
    flush()
    get().addRemoteToolCallProgress(
      "other-thread",
      {
        id: "call-other",
        type: "browser_session",
        session: desktopSession,
      },
      "",
      { streamID: "stream-other", turnID: "turn-other" }
    )
    flush()
    expect(browserOpen()).toBe(false)

    // Viewed thread's active remote stream opens the floating window immediately
    // without appending a bogus tool_call part to output.
    get().startRemoteStream("main", "click article 1", "", identity)
    flush()
    // Mismatched stream identity must not open the window.
    get().addRemoteToolCallProgress(
      "main",
      {
        id: "call-stale",
        type: "browser_session",
        session: desktopSession,
      },
      "",
      { streamID: "stream-stale", turnID: "turn-stale" }
    )
    flush()
    expect(browserOpen()).toBe(false)

    get().addRemoteToolCallProgress(
      "main",
      {
        id: "call-live",
        type: "browser_session",
        session: desktopSession,
      },
      "",
      identity
    )
    flush()
    expect(browserOpen()).toBe(true)
    expect(
      get()
        .streamingAssistant()
        ?.output.some((part) => part.type === "tool_call")
    ).toBe(false)

    // Closing mid-run suppresses further auto-opens until a new command is sent.
    closeBrowser()
    flush()
    get().addRemoteToolCallProgress(
      "main",
      {
        id: "call-live-2",
        type: "browser_session",
        session: desktopSession,
      },
      "",
      identity
    )
    flush()
    expect(browserOpen()).toBe(false)

    get().addSendingCommandMessage(
      [{ type: "text", content: "next turn" }],
      "main",
      "client-msg-rearm"
    )
    flush()
    get().addRemoteToolCallProgress(
      "main",
      {
        id: "call-live-3",
        type: "browser_session",
        session: desktopSession,
      },
      "",
      identity
    )
    flush()
    expect(browserOpen()).toBe(true)

    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
  })

  it("isolates identical session IDs across graphs", () => {
    const get = renderProvider()

    get().startRemoteStream("main", "Main graph question", "")
    flush()
    get().appendRemoteStream("main", "Main answer", "")
    flush()
    get().startRemoteStream("main", "Company graph question", "app_company")
    flush()
    get().appendRemoteStream("main", "Company answer", "app_company")
    flush()

    expect(get().isSessionStreaming("main", "")).toBe(true)
    expect(get().isSessionStreaming("main", "app_company")).toBe(true)
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "Main answer" },
    ])

    get().clearRemoteStream("main", "app_company")
    flush()
    expect(get().isSessionStreaming("main", "app_company")).toBe(false)
    expect(get().isSessionStreaming("main", "")).toBe(true)
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "Main answer" },
    ])
  })

  it("does not refetch the unfinished pair on start", () => {
    const spy = vi.spyOn(queryClient, "invalidateQueries")
    const get = renderProvider()
    spy.mockClear()

    get().startRemoteStream("main", "Queued question")
    flush()
    expect(spy).not.toHaveBeenCalled()
  })

  it("retains peer context through remote stream updates and pending history", () => {
    const provider = renderProvider()
    provider().startRemoteStream("main", "Only the peer body", "", {
      streamID: "peer-stream",
      messageOrigin: "mcp",
      messageContext: peerMessageFixture,
    })
    flush()
    expect(provider().streamingAssistant()?.messageContext).toEqual(
      peerMessageFixture
    )
    provider().startRemoteStream("main", "Only the peer body", "", {
      streamID: "peer-stream",
    })
    flush()
    expect(provider().streamingAssistant()?.messageContext).toEqual(
      peerMessageFixture
    )
  })

  it("does not reuse anonymous row IDs after a provider remount", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1792780000000)
    try {
      const first = renderProvider()
      first().startRemoteStream("main", "First", "", { messageOrigin: "mcp" })
      flush()
      const firstID = first().streamingAssistant()!.pendingMessageId
      cleanup()
      const second = renderProvider()
      second().startRemoteStream("main", "Second", "", {
        messageOrigin: "mcp",
      })
      flush()
      expect(second().streamingAssistant()!.pendingMessageId).not.toBe(firstID)
    } finally {
      clock.mockRestore()
    }
  })

  it("opens distinct anonymous streams without randomUUID even with a fixed clock and random value", () => {
    const originalCrypto = globalThis.crypto
    const clock = vi.spyOn(Date, "now").mockReturnValue(1792780000000)
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5)
    vi.stubGlobal("crypto", { randomUUID: undefined })
    try {
      const first = renderProvider()
      first().startRemoteStream("main", "First", "", { messageOrigin: "mcp" })
      flush()
      const firstID = first().streamingAssistant()!.pendingMessageId
      expect(firstID).toBeTruthy()
      cleanup()
      const second = renderProvider()
      second().startRemoteStream("main", "Second", "", {
        messageOrigin: "mcp",
      })
      flush()
      expect(second().streamingAssistant()!.pendingMessageId).not.toBe(firstID)
    } finally {
      vi.stubGlobal("crypto", originalCrypto)
      clock.mockRestore()
      random.mockRestore()
    }
  })

  it.each([
    ["identified", { turnID: "repeated-start" }],
    ["legacy", {}],
  ])(
    "preserves a %s remote slot when a later start has no prompt text",
    (_, identity) => {
      const get = renderProvider()

      get().startRemoteStream("main", "Queued question", "", identity)
      flush()
      const pendingId = get().streamingAssistant()!.pendingMessageId
      get().appendRemoteStream("main", "Hello")
      flush()

      get().startRemoteStream("main", "", "", identity)
      flush()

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
    }
  )

  it("keeps optimistic attachments when the stream.start echo only has text", () => {
    const get = renderProvider()
    const sourceContext = JSON.stringify({ v: 1, kind: "tool_round" })
    const identity = { turnID: "turn-with-image", sourceContext }
    const optimisticInput = [
      { type: "text" as const, content: "Describe this image" },
      {
        type: "image" as const,
        content: "https://example.com/uploaded-image.png",
      },
    ]

    get().startRemoteStream(
      "main",
      "Describe this image",
      "",
      identity,
      optimisticInput
    )
    flush()
    const pendingId = get().streamingAssistant()!.pendingMessageId

    // The backend stream.start frame currently carries the prompt text, not the
    // full attachment array. Its echo must not replace the richer local input.
    get().startRemoteStream("main", "Describe this image", "", identity)
    flush()

    expect(
      get()
        .messages()
        .find((message) => message.id === pendingId)?.input
    ).toEqual(optimisticInput)
    expect(
      get()
        .messages()
        .find((message) => message.id === pendingId)?.sourceContext
    ).toBe(sourceContext)
  })

  // ditto-app#2109: a queued turn's stream.start carries only the prompt text.
  // The user bubble must keep the image it was sent with while the reply
  // streams, and must not lose it when a later turn retires this stream.
  it("keeps a queued turn's image attachments while its reply streams", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const input = [
      { type: "text" as const, content: "What is in this photo?" },
      {
        type: "image" as const,
        content: "https://example.com/queued-photo.png",
      },
    ]
    const pendingId = get().addCommandMessage(input, "main", "turn-queued-img")
    flush()
    const bubble = () =>
      get()
        .messages()
        .filter((message) => message.id === pendingId)
    const images = () =>
      bubble().flatMap((message) =>
        (message.input ?? []).filter((part) => part.type === "image")
      )
    expect(images()).toHaveLength(1)

    get().startRemoteStream("main", "What is in this photo?", "", {
      turnID: "turn-queued-img",
    })
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingId)
    expect(bubble()).toHaveLength(1)
    expect(images()).toEqual([input[1]])

    get().appendRemoteStream("main", "A dog on a beach")
    flush()
    expect(bubble()).toHaveLength(1)
    expect(images()).toEqual([input[1]])

    // The next queued turn starts before this one's durable pair lands: the
    // retired snapshot of this turn must still carry its image.
    get().startRemoteStream("main", "Next question", "", {
      turnID: "turn-after-img",
    })
    flush()
    expect(bubble()).toHaveLength(1)
    expect(images()).toEqual([input[1]])
    get().clearRemoteStream("main")
    flush()
  })

  it("keeps the queued command's image on the Router turn that answers it", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const typed = "Fix the layout in this screenshot"
    const image = {
      type: "image" as const,
      content: "https://example.com/router-screenshot.png",
    }
    get().addCommandMessage(
      [{ type: "text", content: typed }, image],
      "main",
      "queue-turn-img"
    )
    get().startRemoteStream("main", typed, "", { turnID: "queue-turn-img" })
    flush()
    const identity = {
      streamID: "router-stream-img",
      turnID: "router-stream-img",
      sourceContext: routerSourceContext,
    }
    get().startRemoteStream(
      "main",
      `You are working in the task's repository.\n\nTASK\n${typed}\n`,
      "",
      identity
    )
    flush()
    get().appendRemoteStream("main", "Looking at it", "", identity)
    flush()

    const rows = get()
      .messages()
      .filter((message) =>
        (message.input ?? []).some((part) => part.content.includes(typed))
      )
    expect(rows.map((message) => message.id)).toEqual([
      "remote-router-stream-img",
    ])
    expect(rows[0].input).toContainEqual(image)
    get().clearRemoteStream("main")
    flush()
  })

  it("marks only a slot this device's command send started as a local send", () => {
    const get = renderProvider()
    const identity = { turnID: "turn-local-command" }
    const input = [{ type: "text" as const, content: "Sent from here" }]

    get().startRemoteStream("main", "Sent from here", "", identity, input, true)
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe(
      "remote-turn-local-command"
    )
    expect(get().streamingAssistant()!.localSend).toBe(true)

    // The socket's stream.start echo for the same turn carries no mark and
    // must not turn the local send back into a remote stream.
    get().startRemoteStream("main", "Sent from here", "", identity, input)
    flush()
    expect(get().streamingAssistant()!.localSend).toBe(true)

    // A different turn that only the socket announced (another device, a
    // background resume) replaces the slot and is not a local send.
    get().startRemoteStream("main", "Sent elsewhere", "", {
      turnID: "turn-other-device",
    })
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe(
      "remote-turn-other-device"
    )
    expect(get().streamingAssistant()!.localSend).toBe(false)
    get().clearRemoteStream("main")
    flush()
  })

  it("keeps three interleaved turns isolated and ignores late older frames", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const turn1 = { streamID: "stream-1", turnID: "turn-1" }
    const turn2 = { streamID: "stream-2", turnID: "turn-2" }
    const turn3 = { streamID: "stream-3", turnID: "turn-3" }

    get().startRemoteStream("main", "first", "", turn1)
    flush()
    get().appendRemoteStream("main", "first answer", "", turn1)
    flush()
    const firstPendingID = get().streamingAssistant()!.pendingMessageId

    // A new start may be delivered before the prior terminal when REST fallback
    // streams/replays cross. Retire turn 1 into the cache instead of merging its
    // output into turn 2.
    get().startRemoteStream("main", "second", "", turn2)
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe("remote-turn-2")
    expect(get().streamingAssistant()!.output).toEqual([])
    await vi.waitFor(() => {
      expect(
        get()
          .messages()
          .some((message) => message.id === firstPendingID)
      ).toBe(true)
    })

    get().appendRemoteStream("main", " late first", "", turn1)
    flush()
    get().finishRemoteStream("main", "pair-1", "", turn1)
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe("remote-turn-2")
    get().appendRemoteStream("main", "second answer", "", turn2)
    flush()

    // Repeat the same boundary with a third queued turn. Turn 2 is retained,
    // while its late terminal cannot clear or relabel turn 3.
    get().startRemoteStream("main", "third", "", turn3)
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe("remote-turn-3")
    expect(get().streamingAssistant()!.output).toEqual([])
    get().finishRemoteStream("main", "pair-2", "", turn2)
    flush()
    get().appendRemoteStream("main", " late second", "", turn2)
    flush()
    get().appendRemoteStream("main", "third answer", "", turn3)
    flush()

    expect(get().streamingAssistant()!.pendingMessageId).toBe("remote-turn-3")
    expect(get().streamingAssistant()!.output).toEqual([
      { type: "text", content: "third answer" },
    ])
    expect(
      get()
        .messages()
        .find((message) => message.id === "remote-turn-3")?.input
    ).toEqual([{ type: "text", content: "third" }])
  })

  it("finalizes a remote pair into the cache before clearing its live slot", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-final", turnID: "turn-final" }

    get().startRemoteStream("main", "question", "", identity)
    flush()
    get().appendRemoteStream("main", "answer", "", identity)
    flush()
    const pendingID = get().streamingAssistant()!.pendingMessageId
    get().setRemotePairID("main", "pair-final", "", identity)
    flush()
    get().finishRemoteStream("main", undefined, "", identity)
    flush()

    expect(get().streamingAssistant()).toBeNull()
    expect(get().messages()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: pendingID,
          input: [{ type: "text", content: "question" }],
          output: [{ type: "text", content: "answer" }],
        }),
      ])
    )
  })

  // A hidden page (a background tab, a locked screen) runs no animation frames,
  // so a frame-deferred id swap left finished turns on their `pending-*` /
  // `remote-*` placeholder — persisted that way across a reload — and Copy
  // link on them 404'd.
  describe("on a hidden page", () => {
    let visibility: ReturnType<typeof vi.spyOn>
    let raf: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden")
      raf = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation(() => 0)
    })
    afterEach(() => {
      visibility.mockRestore()
      raf.mockRestore()
    })

    it("swaps a finished local send to its durable pair id", async () => {
      const get = renderProvider()
      await vi.waitFor(() => expect(get().isLoading()).toBe(false))
      const pendingID = get().addOptimisticMessage(
        [{ type: "text", content: "question" }],
        "main"
      )
      flush()
      get().updateOptimisticResponse("answer")
      flush()
      get().finalizeOptimisticMessage("pair-hidden-local")
      flush()

      await vi.waitFor(() => {
        const ids = get()
          .messages()
          .map((message) => message.id)
        expect(ids).toContain("pair-hidden-local")
        expect(ids).not.toContain(pendingID)
      })
    })

    it("swaps a finished socket turn to its durable pair id", async () => {
      const get = renderProvider()
      await vi.waitFor(() => expect(get().isLoading()).toBe(false))
      const identity = { streamID: "stream-hidden", turnID: "turn-hidden" }
      get().startRemoteStream("main", "question", "", identity)
      flush()
      get().appendRemoteStream("main", "answer", "", identity)
      flush()
      const pendingID = get().streamingAssistant()!.pendingMessageId
      get().setRemotePairID("main", "pair-hidden-remote", "", identity)
      flush()
      get().finishRemoteStream("main", undefined, "", identity)
      flush()

      const ids = get()
        .messages()
        .map((message) => message.id)
      expect(ids).toContain("pair-hidden-remote")
      expect(ids).not.toContain(pendingID)
    })
  })

  it("keeps answer text replayed after the queue completion in the finalized row", async () => {
    // DITTO-2041: after a reconnect, the queue row's `message completed` can
    // arrive before the replayed stream frames that carry the rest of the
    // answer. Text appended in that window must reach the finalized row.
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-replay", turnID: "turn-replay" }
    get().addCommandMessage(
      [{ type: "text" as const, content: "question" }],
      "main",
      "turn-replay"
    )
    flush()
    get().startRemoteStream("main", "question", "", identity)
    flush()
    get().appendRemoteStream("main", "Computing.", "", identity)
    get().addRemoteToolCallProgress(
      "main",
      { id: "call-1", name: "run_code", arguments: "{}" },
      "",
      identity
    )
    get().addRemoteToolResult(
      "main",
      { id: "call-1", output: "391" },
      "",
      identity
    )
    flush()
    fetchMock.mockImplementation(() => new Promise(() => {}))
    get().confirmRemoteStreamCompletion("main", "", identity)
    flush()

    get().appendRemoteStream("main", "FINAL 391", "", identity)
    get().setRemotePairID("main", "pair-replay", "", identity)
    flush()
    get().finishRemoteStream("main", undefined, "", identity)
    flush()

    await vi.waitFor(() =>
      expect(get().messages()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "pair-replay",
            output: expect.arrayContaining([
              { type: "text", content: "Computing." },
              { type: "text", content: "FINAL 391" },
            ]),
          }),
        ])
      )
    )
  })

  it("ends a remote turn whose start and done arrive in one task", async () => {
    // A reconnect replays a turn that ran while the socket was parked (the
    // window hidden behind the X sign-in browser) as one burst: stream.start
    // through stream.done with no flush between them when no composer is
    // mounted to flush on prompt.status. stream.done must still find and
    // clear the slot, or the chat shows "Ditto is typing..." and Stop forever.
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-burst", turnID: "turn-burst" }
    get().startRemoteStream("main", "queued digest", "", identity)
    get().appendRemoteStream("main", "Hello", "", identity)
    get().finishRemoteStream("main", undefined, "", identity)
    flush()

    expect(get().hasActivePendingMessage()).toBe(false)
    expect(get().streamingAssistant()).toBeFalsy()
    expect(get().isSessionStreaming("main", "")).toBe(false)
  })

  it("matches a turn.completed to a start replayed in the same task", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-burst-2", turnID: "turn-burst-2" }
    get().startRemoteStream("main", "queued digest", "", identity)
    get().appendRemoteStream("main", "Hello", "", identity)
    get().confirmRemoteStreamCompletion("main", "", identity)
    flush()

    // The slot was found and handed to completion, not left streaming
    // untouched behind an uncommitted write.
    expect(get().isSessionStreaming("main", "")).toBe(false)
  })

  it("clears a remote stream when start and resume.miss arrive in one task", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = {
      streamID: "stream-miss-burst",
      turnID: "turn-miss-burst",
    }
    get().startRemoteStream("main", "queued digest", "", identity)
    get().clearRemoteStream("main", "", identity)
    flush()

    expect(get().hasActivePendingMessage()).toBe(false)
    expect(get().streamingAssistant()).toBeFalsy()
    expect(get().isSessionStreaming("main", "")).toBe(false)
  })

  it("settles an unstarted remote placeholder when start and canceled message arrive in one task", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().startRemoteStream("main", "", "", { turnID: "turn-cancel-burst" })
    get().settleUnstartedRemoteStream("main", "", "turn-cancel-burst", {
      canceled: true,
      canceledQueueRow: true,
    })
    flush()

    expect(get().hasActivePendingMessage()).toBe(false)
    expect(get().streamingAssistant()).toBeFalsy()
    expect(get().isSessionStreaming("main", "")).toBe(false)
  })

  it("adopts a queued turn pair when start and completed message with resultPairID arrive in one task", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "check social" }],
      "main",
      "turn-adopt-burst"
    )
    get().startRemoteStream("main", "working", "", {
      streamID: "stream-adopt-burst",
      turnID: "turn-adopt-burst",
    })
    get().adoptQueuedTurnPair("main", "", "turn-adopt-burst", "pair-adopted-1")
    flush()

    expect(get().hasActivePendingMessage()).toBe(false)
    expect(get().streamingAssistant()).toBeFalsy()
    expect(get().isSessionStreaming("main", "")).toBe(false)
  })

  it("finalizes from stream frames held behind a pending read", async () => {
    // DITTO-2041: on a reconnect the replayed frames land while another read
    // is pending. A view that reads the live reply beside that read holds the
    // slot's writes back from plain reads until it lands, so stream.done must
    // finalize from the latest frames, not from what was last committed.
    let ctx!: ConversationContext
    const [gate, setGate] = createSignal(0)
    const Harness = () => {
      ctx = useConversationHistory()
      const pendingRead = createMemo(async () => {
        const value = gate()
        if (value > 0) await new Promise<never>(() => {})
        return value
      })
      const view = createMemo(
        () => `${pendingRead()}:${ctx.streamingAssistant()?.output.length ?? 0}`
      )
      return <span>{view()}</span>
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ConversationProvider>
          <Loading fallback={null}>
            <Harness />
          </Loading>
        </ConversationProvider>
      </QueryClientProvider>
    ))
    await vi.waitFor(() => expect(ctx.isLoading()).toBe(false))
    const identity = { streamID: "stream-held", turnID: "turn-held" }
    ctx.startRemoteStream("main", "question", "", identity)
    flush()
    ctx.appendRemoteStream("main", "Computing.", "", identity)
    ctx.addRemoteToolResult(
      "main",
      { id: "call-1", output: "391" },
      "",
      identity
    )
    flush()

    setGate(1)
    flush()
    ctx.appendRemoteStream("main", "FINAL 391", "", identity)
    flush()
    ctx.setRemotePairID("main", "pair-held", "", identity)
    flush()
    ctx.finishRemoteStream("main", undefined, "", identity)
    flush()

    const rows = queryClient
      .getQueryCache()
      .getAll()
      .flatMap(
        (query) =>
          (
            query.state.data as
              | { pages?: { items: { id: string; output: unknown }[] }[] }
              | undefined
          )?.pages?.flatMap((page) => page.items) ?? []
      )
    const finalized = rows.find(
      (row) => row.id === "pair-held" || row.id === "remote-turn-held"
    )
    expect(finalized?.output).toEqual(
      expect.arrayContaining([{ type: "text", content: "FINAL 391" }])
    )
  })

  it("keeps a completed queued turn visible until durable hydration succeeds", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-recover", turnID: "turn-recover" }
    const durablePair = {
      id: "pair-recovered",
      input: [{ type: "text" as const, content: "question" }],
      output: [{ type: "text" as const, content: "durable answer" }],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    }
    let resolveHydration!: (value: {
      items: (typeof durablePair)[]
      nextCursor: string
    }) => void

    get().startRemoteStream("main", "question", "", identity)
    flush()
    get().appendRemoteStream("main", "streamed answer", "", identity)
    flush()
    const pendingID = get().streamingAssistant()!.pendingMessageId
    expect(get().streamingAssistant()!.completed).toBe(false)
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHydration = resolve
        })
    )

    get().confirmRemoteStreamCompletion("main", "", identity)
    flush()

    await vi.waitFor(() => expect(resolveHydration).toBeDefined())
    // DITTO-1938: the bridging row is a finished reply, not a streaming one.
    expect(get().streamingAssistant()!.completed).toBe(true)
    expect(get().hasActivePendingMessage()).toBe(false)
    expect(get().isSessionStreaming("main")).toBe(false)
    expect(get().isAnySessionStreaming()).toBe(false)
    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingID)
    expect(
      get()
        .messages()
        .some((message) => message.id === pendingID)
    ).toBe(true)

    resolveHydration({ items: [durablePair], nextCursor: "" })

    await vi.waitFor(() => expect(get().streamingAssistant()).toBeNull())
    expect(get().messages()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "pair-recovered",
          output: [{ type: "text", content: "durable answer" }],
        }),
      ])
    )
  })

  it("does not delete a completed queued turn when durable hydration fails", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-offline", turnID: "turn-offline" }

    get().startRemoteStream("main", "question", "", identity)
    flush()
    get().appendRemoteStream("main", "answer so far", "", identity)
    flush()
    const pendingID = get().streamingAssistant()!.pendingMessageId
    fetchMock.mockRejectedValueOnce(new Error("network down"))

    get().confirmRemoteStreamCompletion("main", "", identity)
    flush()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingID)
    // Until a reconnect hydrates it, the kept row must read as finished.
    expect(get().streamingAssistant()!.completed).toBe(true)
    expect(
      get()
        .messages()
        .some((message) => message.id === pendingID)
    ).toBe(true)
    expect(get().hasActivePendingMessage()).toBe(false)
    expect(get().isSessionStreaming("main")).toBe(false)
    expect(get().isAnySessionStreaming()).toBe(false)
  })

  it("does not let a failed recovery retire the next local send", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-stale", turnID: "turn-stale" }

    get().startRemoteStream("main", "question", "", identity)
    flush()
    fetchMock.mockRejectedValueOnce(new Error("network down"))
    get().confirmRemoteStreamCompletion("main", "", identity)
    flush()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    const pairID = get().addOptimisticMessage([
      { type: "text" as const, content: "a fresh local send" },
    ])
    flush()

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(get().streamingAssistant()?.pendingMessageId).toBe(pairID)
    expect(get().isSessionStreaming("main")).toBe(true)
    expect(
      get()
        .messages()
        .some((message) => message.id === pairID)
    ).toBe(true)
  })

  it("does not let a failed recovery mark the next remote turn completed", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const staleIdentity = { streamID: "stream-stale", turnID: "turn-stale" }
    const freshIdentity = { streamID: "stream-fresh", turnID: "turn-fresh" }

    get().startRemoteStream("main", "stale question", "", staleIdentity)
    flush()
    fetchMock.mockRejectedValueOnce(new Error("network down"))
    get().confirmRemoteStreamCompletion("main", "", staleIdentity)
    flush()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    get().startRemoteStream("main", "fresh question", "", freshIdentity)
    flush()

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      "remote-turn-fresh"
    )
    expect(get().isSessionStreaming("main")).toBe(true)
    expect(get().isAnySessionStreaming()).toBe(true)
  })

  it("hydrates and retires a completed background turn without opening it", async () => {
    const [activeThread, setActiveThread] = createSignal<string | null>(null)
    activeThreadIdAccessor = activeThread
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = {
      streamID: "stream-background",
      turnID: "turn-background",
    }
    const durablePair = {
      id: "pair-background",
      input: [{ type: "text" as const, content: "background question" }],
      output: [{ type: "text" as const, content: "background answer" }],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    }
    fetchMock.mockResolvedValueOnce({ items: [durablePair], nextCursor: "" })

    get().startRemoteStream("agent-b", "background question", "", identity)
    flush()
    expect(get().isSessionStreaming("agent-b")).toBe(true)
    expect(get().isAnySessionStreaming()).toBe(true)

    get().confirmRemoteStreamCompletion("agent-b", "", identity)
    flush()

    // Recovery placeholders never keep the sidebar/app-wide queue busy while
    // the background hydration is in flight.
    expect(get().isSessionStreaming("agent-b")).toBe(false)
    expect(get().isAnySessionStreaming()).toBe(false)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const backgroundURL = fetchMock.mock.calls[1]?.[0] as () => string
    expect(backgroundURL()).toContain("session_id=agent-b")

    // Opening the thread after the background fetch sees only the durable pair,
    // proving its synthetic slot was retired without needing activation first.
    setActiveThread("agent-b")
    flush()
    await vi.waitFor(() => expect(get().streamingAssistant()).toBeNull())
    expect(get().messages()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "pair-background" }),
      ])
    )
  })

  it("does not recover a terminal frame that has no turn identity", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = { streamID: "stream-current", turnID: "turn-current" }

    get().startRemoteStream("main", "current question", "", identity)
    flush()
    get().confirmRemoteStreamCompletion("main", "", {})
    flush()

    expect(get().isSessionStreaming("main")).toBe(true)
    expect(get().hasActivePendingMessage()).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("does not append to a session with no live slot", () => {
    const get = renderProvider()
    get().appendRemoteStream("main", "orphan")
    flush()
    expect(get().streamingAssistant()).toBeNull()
  })

  it.each([
    ["application/pdf", "Report", true],
    ["", "Report.PDF", true],
    ["image/png", "Landscape", false],
  ] as const)(
    "identifies a presented preview for %s %s",
    (contentType, title, pdfPreview) => {
      const get = renderProvider()
      get().startRemoteStream("main", "Show my file")
      flush()
      get().presentRemoteArtifact("main", {
        toolCallID: "show-file",
        previewURL: "https://example.com/thumb.png",
        artifact: { id: "file-id", agentId: "main", contentType, title },
      })
      flush()
      const part = get()
        .streamingAssistant()!
        .output.find((item) => item.type === "tool_result_image")
      expect(JSON.parse(part!.toolCallResponse!.output)).toMatchObject({
        pdfPreview,
        artifactId: "file-id",
        agentId: "main",
      })
    }
  )

  it("renders remote tool progress, results, and progressive images", () => {
    const get = renderProvider()
    get().startRemoteStream("main", "Make an image")
    flush()

    get().addRemoteToolCallProgress("main", {
      id: "image-tool",
      name: "create_image",
      arguments: '{"title":"Sunrise"}',
    })
    flush()
    get().addRemoteToolCallCompleted("main", {
      id: "image-tool",
      name: "create_image",
    })
    flush()
    get().setRemoteImagePartial("main", {
      id: "image-tool",
      b64: "cHJldmlldw==",
    })
    flush()
    get().setRemoteImageCompleted("main", {
      id: "image-tool",
      url: "https://example.com/final.png",
      alt: "Sunrise",
    })
    flush()

    get().addRemoteToolCallProgress("main", {
      id: "search-tool",
      name: "search",
      arguments: '{"q":"weather"}',
    })
    flush()
    get().addRemoteToolCallCompleted("main", {
      id: "search-tool",
      name: "search",
    })
    flush()
    get().addRemoteToolResult("main", {
      id: "search-tool",
      output: '{"result":"clear"}',
    })
    flush()

    expect(get().streamingAssistant()!.output).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool_call",
          toolCall: expect.objectContaining({ id: "image-tool" }),
        }),
        expect.objectContaining({
          type: "tool_result_image",
          content: "https://example.com/final.png",
          toolCallResponse: expect.objectContaining({ id: "image-tool" }),
        }),
        expect.objectContaining({
          type: "tool_result",
          toolCallResponse: {
            id: "search-tool",
            output: '{"result":"clear"}',
          },
        }),
      ])
    )
  })

  it("keeps the first Auto decision of a turn, locally and over the socket", () => {
    const get = renderProvider()
    const routing = (model: string) => ({
      mode: "auto",
      model,
      effort: "low",
      candidates: ["openai/gpt-6-luna", "openai/gpt-6.1-sol"],
      level: "balanced",
      tier: "fast",
      reason: "simple",
    })
    // No turn in flight: nothing to attach a decision to.
    get().setAutoDecision(routing("openai/gpt-6-luna"))
    flush()
    expect(get().streamingAssistant()).toBeNull()

    get().addOptimisticMessage([{ type: "text", content: "Hi" }])
    flush()
    get().setAutoDecision({ mode: "auto" })
    flush()
    expect(get().streamingAssistant()!.autoDecision).toBeUndefined()
    get().setAutoDecision(routing("openai/gpt-6-luna"))
    flush()
    // The notice can arrive twice; a repeat must not restart the roll.
    get().setAutoDecision(routing("openai/gpt-6.1-sol"))
    flush()
    expect(get().streamingAssistant()!.autoDecision).toMatchObject({
      model: "openai/gpt-6-luna",
      effort: "low",
    })
  })

  it("preserves image-result provenance when a later local result updates only its output", () => {
    const get = renderProvider()
    get().addOptimisticMessage([{ type: "text", content: "Make an image" }])
    flush()
    get().setImagePartial("image-tool", 0, "cHJldmlldw==")
    flush()
    get().addToolResult({
      id: "image-tool",
      output: "first",
      originToolName: "manage_billing",
    })
    flush()
    get().addToolResult({ id: "image-tool", output: "updated" })
    flush()
    const image = get()
      .streamingAssistant()!
      .output.find((part) => part.type === "tool_result_image")
    expect(image?.toolCallResponse).toEqual({
      id: "image-tool",
      output: "updated",
      originToolName: "manage_billing",
    })
  })

  it.each(["local", "remote", "remote-PascalCase"])(
    "preserves code-mode billing provenance in %s streams",
    (source) => {
      const get = renderProvider()
      const result = {
        id: "code:billing:1",
        output: '{"kind":"billing_control"}',
        originToolName: "manage_billing",
      }
      if (source === "local") {
        get().addOptimisticMessage([{ type: "text", content: "Show plans" }])
        flush()
        get().addToolResult(result)
        flush()
      } else {
        get().startRemoteStream("main", "Show plans")
        flush()
        get().addRemoteToolResult(
          "main",
          source === "remote-PascalCase"
            ? {
                id: result.id,
                output: result.output,
                OriginToolName: result.originToolName,
              }
            : result
        )
        flush()
      }
      expect(
        get()
          .streamingAssistant()!
          .output.find((part) => part.toolCallResponse?.id === result.id)
          ?.toolCallResponse
      ).toEqual(result)
      if (source !== "local") {
        const updated = {
          id: result.id,
          output: '{"kind":"billing_control","updated":true}',
        }
        get().addRemoteToolResult("main", updated)
        flush()
        expect(
          get()
            .streamingAssistant()!
            .output.find((part) => part.toolCallResponse?.id === result.id)
            ?.toolCallResponse
        ).toEqual({ ...result, ...updated })
      }
    }
  )

  it("keeps remote tool argument buffers isolated by session", () => {
    const get = renderProvider()
    get().startRemoteStream("main", "Visible turn")
    flush()
    get().addRemoteToolCallProgress("main", {
      id: "visible-tool",
      name: "search",
      arguments: '{"q":"visible"}',
    })
    flush()

    get().startRemoteStream("agent-b", "Background turn")
    flush()
    get().addRemoteToolCallProgress("agent-b", {
      id: "background-tool",
      name: "search",
      arguments: '{"q":"background"}',
    })
    flush()

    expect(get().streamingAssistant()!.streamingArgs()).toEqual(
      new Map([["visible-tool", '{"q":"visible"}']])
    )
  })

  it("appends every local tool argument delta, including repeated suffixes", () => {
    const get = renderProvider()
    get().addOptimisticMessage(
      [{ type: "text", content: "Search twice" }],
      "main"
    )
    flush()

    get().addToolCallProgress({
      id: "local-tool",
      name: "search",
      arguments: "",
    })
    flush()
    for (const argumentsDelta of ['{"query":"', "t", "o", "o", "l", '"}']) {
      get().addToolCallProgress({ arguments: argumentsDelta })
      flush()
    }

    expect(get().streamingAssistant()!.streamingArgs()).toEqual(
      new Map([["local-tool", '{"query":"tool"}']])
    )
  })

  it("keeps remote tool deltas visible when continuation events omit identity", () => {
    const get = renderProvider()
    get().startRemoteStream("main", "Search twice")
    flush()

    get().addRemoteToolCallProgress("main", {
      id: "remote-tool",
      name: "search",
      arguments: '{"query":"',
    })
    flush()
    for (const argumentsDelta of ["t", "o", "o", "l", '"}']) {
      get().addRemoteToolCallProgress("main", {
        arguments: argumentsDelta,
      })
      flush()
    }

    expect(get().streamingAssistant()!.streamingArgs()).toEqual(
      new Map([["remote-tool", '{"query":"tool"}']])
    )
  })

  it("keeps interleaved remote tool argument buffers isolated by id", () => {
    const get = renderProvider()
    get().startRemoteStream("main", "Run two tools")
    flush()

    for (const [id, name, argumentsDelta] of [
      ["tool-a", "search", '{"q":"'],
      ["tool-b", "fetch", '{"url":"'],
      ["tool-a", "", "ditto"],
      ["tool-b", "", "example.com"],
      ["tool-a", "", '"}'],
      ["tool-b", "", '"}'],
    ]) {
      get().addRemoteToolCallProgress("main", {
        id,
        name,
        arguments: argumentsDelta,
      })
      flush()
    }

    expect(get().streamingAssistant()!.streamingArgs()).toEqual(
      new Map([
        ["tool-a", '{"q":"ditto"}'],
        ["tool-b", '{"url":"example.com"}'],
      ])
    )
  })

  it("does not clear a local optimistic SSE slot via remote cleanup", () => {
    const get = renderProvider()

    const pendingId = get().addOptimisticMessage(
      [{ type: "text", content: "Local question" }],
      "main",
      "cm-local"
    )
    flush()
    get().clearRemoteStream("main")
    flush()

    expect(get().streamingAssistant()!.pendingMessageId).toBe(pendingId)
  })
})

// A Ditto Router turn (a Ditto Code run) as the gateway streams it
// (backend pkg/services/inference/live.go): one stream whose id is also its
// turn id, the recording's provenance on stream.start, and the harness
// prompt, which wraps what the user typed, as the turn's text.
const routerSourceContext = JSON.stringify({
  v: 1,
  kind: "chat",
  model: "Code Model",
  api: "openai",
  sessionId: "code-session-1",
})
const routerIdentity = (streamID: string) => ({
  streamID,
  turnID: streamID,
  sourceContext: routerSourceContext,
})
const harnessPrompt = (typed: string) =>
  `You are working in the task's repository.\n\nTASK\n${typed}\n`

describe("Ditto Router turns", () => {
  it("keeps a retained input hidden under its retired stream until the matching pre-pair failure", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const typed = "Retain this interrupted input"
    const id = get().addCommandMessage(
      [{ type: "text", content: typed }],
      "main",
      "retired-queue-row",
      { codeTask: true }
    )
    get().markCommandMessageRunning("main", "", "retired-queue-row")
    flush()
    const identity = routerIdentity("retired-associated-stream")
    get().startRemoteStream("main", harnessPrompt(typed), "", identity)
    flush()
    get().startRemoteStream(
      "main",
      harnessPrompt("Later work"),
      "",
      routerIdentity("newer-stream")
    )
    flush()
    expect(
      get()
        .messages()
        .filter((message) =>
          message.input?.some((part) => part.content.includes(typed))
        )
    ).toHaveLength(1)
    fetchMock.mockImplementation(() => new Promise(() => {}))
    get().finishRemoteStream("main", "", "", identity, "Interrupted")
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .find((message) => message.id === id)?.input
      ).toEqual([{ type: "text", content: typed }])
    )
    expect(
      get()
        .messages()
        .find((message) => message.id === id)?.output
    ).toEqual([{ type: "text", content: "Interrupted" }])
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      "remote-newer-stream"
    )
  })

  it("keeps an associated input when a late cancel settles after its unsaved stream disappears", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const id = get().addCommandMessage(
      [{ type: "text", content: "Started but unsaved" }],
      "main",
      "started-unsaved-row",
      { codeTask: true }
    )
    get().markCommandMessageRunning("main", "", "started-unsaved-row")
    flush()
    const identity = routerIdentity("started-unsaved-stream")
    get().startRemoteStream(
      "main",
      harnessPrompt("Started but unsaved"),
      "",
      identity
    )
    flush()
    get().clearRemoteStream("main", "", identity)
    flush()
    get().settleUnstartedRemoteStream("main", "", "started-unsaved-row", {
      canceled: true,
    })
    flush()
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === id)
    ).toBe(true)
  })

  it("never hydrates another account's retained confirmed input", async () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-1",
    })
    authMocks.user = user
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const id = get().addCommandMessage(
      [{ type: "text", content: "Owned confirmed input" }],
      "main",
      "owned-row",
      { codeTask: true }
    )
    cleanup()
    queryClient.clear()
    resetPendingCommandMessagesForTesting(true)
    setUser({ uid: "user-2" })
    flush()
    const other = renderProvider()
    await vi.waitFor(() => expect(other().isLoading()).toBe(false))
    expect(
      other()
        .messages()
        .some((message) => message.id === id)
    ).toBe(false)
    setUser({ uid: "user-1" })
    flush()
    await vi.waitFor(() =>
      expect(
        other()
          .messages()
          .some((message) => message.id === id)
      ).toBe(true)
    )
  })

  it("restores the original confirmed input when a stream fails before saving a pair", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const input = [
      { type: "text" as const, content: "Recover these exact edits" },
    ]
    const id = get().addCommandMessage(input, "main", "unsaved-row", {
      codeTask: true,
    })
    get().markCommandMessageRunning("main", "", "unsaved-row")
    flush()
    const identity = routerIdentity("unsaved-stream")
    get().startRemoteStream(
      "main",
      harnessPrompt(input[0].content),
      "",
      identity
    )
    flush()
    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(["remote-unsaved-stream"])
    get().finishRemoteStream("main", "", "", identity, "Try again")
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .find((message) => message.id === id)
      ).toEqual(
        expect.objectContaining({
          input,
          output: [{ type: "text", content: "Try again" }],
        })
      )
    )
    cleanup()
    queryClient.clear()
    // Discard the module mirror, as a reload would, without clearing this tab's
    // persisted bridge. History remains empty because the gateway never saved.
    resetPendingCommandMessagesForTesting(true)
    const reloaded = renderProvider()
    await vi.waitFor(() =>
      expect(
        reloaded()
          .messages()
          .find((message) => message.id === id)?.input
      ).toEqual(input)
    )
  })

  it("retains confirmed input across a reload during a stream and removes it only after pair.created", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const input = [
      { type: "text" as const, content: "Survive a reload midstream" },
    ]
    const id = get().addCommandMessage(input, "main", "reload-row", {
      codeTask: true,
    })
    get().markCommandMessageRunning("main", "", "reload-row")
    flush()
    get().startRemoteStream(
      "main",
      harnessPrompt(input[0].content),
      "",
      routerIdentity("reload-stream")
    )
    flush()
    cleanup()
    queryClient.clear()
    resetPendingCommandMessagesForTesting(true)
    const reloaded = renderProvider()
    await vi.waitFor(() =>
      expect(
        reloaded()
          .messages()
          .find((message) => message.id === id)?.input
      ).toEqual(input)
    )
    const identity = routerIdentity("reload-stream")
    reloaded().startRemoteStream(
      "main",
      harnessPrompt(input[0].content),
      "",
      identity
    )
    flush()
    expect(
      reloaded()
        .messages()
        .map((message) => message.id)
    ).toEqual(["remote-reload-stream"])
    reloaded().setRemotePairID("main", "saved-pair", "", identity)
    flush()
    reloaded().clearRemoteStream("main", "", identity)
    flush()
    expect(
      reloaded()
        .messages()
        .some((message) => message.id === id)
    ).toBe(false)
    cleanup()
    queryClient.clear()
    resetPendingCommandMessagesForTesting(true)
    const afterSaved = renderProvider()
    await vi.waitFor(() => expect(afterSaved().isLoading()).toBe(false))
    expect(
      afterSaved()
        .messages()
        .some((message) => message.id === id)
    ).toBe(false)
  })

  it("clears an ephemeral running association when reactive auth becomes unavailable", async () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-1",
    })
    authMocks.user = user
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const id = get().addCommandMessage(
      [{ type: "text", content: "Old running row" }],
      "main",
      "auth-gap-row",
      { codeTask: true }
    )
    get().markCommandMessageRunning("main", "", "auth-gap-row")
    flush()
    setUser(null)
    flush()
    await Promise.resolve()
    get().settleUnstartedRemoteStream("main", "", "auth-gap-row")
    flush()
    setUser({ uid: "user-1" })
    flush()
    await Promise.resolve()
    get().startRemoteStream(
      "main",
      harnessPrompt("Unrelated work"),
      "",
      routerIdentity("after-auth-gap")
    )
    flush()
    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(expect.arrayContaining([id, "remote-after-auth-gap"]))
  })

  it("keeps a finished turn's provenance so it still renders as its trace", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = routerIdentity("router-stream-done")

    get().startRemoteStream("main", harnessPrompt("Run it"), "", identity)
    flush()
    get().addRemoteToolCallProgress(
      "main",
      { id: "call-1", name: "bash", arguments: '{"command":"ls"}' },
      "",
      identity
    )
    flush()
    get().addRemoteToolCallCompleted(
      "main",
      { id: "call-1", name: "bash" },
      "",
      identity
    )
    flush()
    get().addRemoteToolResult(
      "main",
      { id: "call-1", output: "README.md" },
      "",
      identity
    )
    flush()
    const pendingID = get().streamingAssistant()!.pendingMessageId
    expect(get().streamingAssistant()!.sourceContext).toBe(routerSourceContext)

    get().finishRemoteStream("main", "router-pair-done", "", identity)
    flush()

    expect(get().streamingAssistant()).toBeNull()
    expect(
      get()
        .messages()
        .find((message) => message.id === pendingID)
    ).toEqual(
      expect.objectContaining({
        sourceContext: routerSourceContext,
        output: expect.arrayContaining([
          expect.objectContaining({ type: "tool_call" }),
        ]),
      })
    )
  })

  it("never lists a finishing queued turn twice while its id is swapped", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const typed = "One sentence about otters"
    const bubbleID = get().addCommandMessage(
      [{ type: "text", content: typed }],
      "main",
      "queue-turn-otters"
    )
    get().startRemoteStream("main", typed, "", { turnID: "queue-turn-otters" })
    flush()
    get().appendRemoteStream("main", "Otters hold hands.", "", {
      turnID: "queue-turn-otters",
    })
    flush()
    const rowsWithPrompt = () =>
      get()
        .messages()
        .filter((message) =>
          (message.input ?? []).some((part) => part.content.includes(typed))
        )
        .map((message) => message.id)
    // Every state the feed can render between the stream ending and the
    // cache's deferred id swap: the bridge already names the durable pair, the
    // cache still has the remote row. Both at once drew the pair twice.
    const seen: string[][] = []
    const stop = createRoot((dispose) => {
      createEffect(rowsWithPrompt, (rows) => {
        seen.push(rows)
      })
      return dispose
    })
    flush()
    get().finishRemoteStream("main", "pair-otters", "", {
      turnID: "queue-turn-otters",
    })
    flush()
    seen.push(rowsWithPrompt())
    await vi.waitFor(() => expect(rowsWithPrompt()).toEqual(["pair-otters"]))
    stop()
    expect(seen.every((ids) => ids.length === 1)).toBe(true)
    expect(seen[0]).toEqual([bubbleID])
  })

  it("replaces the follow-up bubble it answers instead of keeping both", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const typed = "Make greet print in uppercase"
    const bubbleID = get().addCommandMessage(
      [{ type: "text", content: typed }],
      "main",
      "queue-turn-1"
    )
    // The composer opens a placeholder for a follow-up that starts at once.
    get().startRemoteStream("main", typed, "", { turnID: "queue-turn-1" })
    flush()
    expect(get().streamingAssistant()!.pendingMessageId).toBe(bubbleID)

    const identity = routerIdentity("router-stream-1")
    get().startRemoteStream("main", harnessPrompt(typed), "", identity)
    flush()

    const rowsWithPrompt = () =>
      get()
        .messages()
        .filter((message) =>
          (message.input ?? []).some((part) => part.content.includes(typed))
        )
    expect(rowsWithPrompt().map((message) => message.id)).toEqual([
      "remote-router-stream-1",
    ])

    get().finishRemoteStream("main", "router-pair-1", "", identity)
    flush()
    await vi.waitFor(() =>
      expect(rowsWithPrompt().map((message) => message.id)).toEqual([
        "router-pair-1",
      ])
    )
  })

  it("draws the Router turn answering a queued command while another send awaits its acknowledgement", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const typed = "Rename the helper"
    get().addCommandMessage(
      [{ type: "text", content: typed }],
      "main",
      "queue-turn-2"
    )
    get().startRemoteStream("main", typed, "", { turnID: "queue-turn-2" })
    flush()
    // A second send from this device, not yet acknowledged by the server.
    get().addSendingCommandMessage(
      [{ type: "text", content: "And add a test" }],
      "main",
      "cmid-4"
    )
    flush()

    const identity = routerIdentity("router-stream-2")
    get().startRemoteStream("main", harnessPrompt(typed), "", identity)
    flush()

    const ids = get()
      .messages()
      .map((message) => message.id)
    expect(ids).toContain("remote-router-stream-2")
    expect(ids).toContain("sending-cmid-4")
  })

  it("lets the answered queue row's completion finalize the Router turn", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "Follow up" }],
      "main",
      "queue-turn-2"
    )
    flush()
    get().startRemoteStream("main", "Follow up", "", {
      turnID: "queue-turn-2",
    })
    flush()
    const identity = routerIdentity("router-stream-2")
    get().startRemoteStream("main", harnessPrompt("Follow up"), "", identity)
    flush()
    get().setRemotePairID("main", "router-pair-2", "", identity)
    flush()

    // stream.done was lost; the queue row's durable completion arrives.
    get().confirmRemoteStreamCompletion("main", "", { turnID: "queue-turn-2" })
    flush()

    expect(get().streamingAssistant()).toBeNull()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).toEqual(["router-pair-2"])
    )
  })

  it("discards the synthetic remote command row after durable REST hydration retires the stream", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "Generate a skyline image" }],
      "main",
      "img-turn-1"
    )
    flush()
    get().startRemoteStream("main", "Generate a skyline image", "", {
      turnID: "img-turn-1",
      streamID: "img-stream-1",
    })
    flush()

    // Server saved the generated-image pair, but pair.created / stream.done was missed.
    fetchMock.mockResolvedValueOnce({
      items: [
        {
          id: "pair-img-1",
          input: [{ type: "text", content: "Generate a skyline image" }],
          output: [
            {
              type: "image_tool_result",
              content: "https://storage.test/skyline.png",
            },
          ],
          timestamp: new Date().toISOString(),
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ],
      nextCursor: "",
    })

    get().confirmRemoteStreamCompletion("main", "", {
      turnID: "img-turn-1",
      streamID: "img-stream-1",
    })
    flush()

    await vi.waitFor(() => {
      expect(get().streamingAssistant()).toBeNull()
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).toEqual(["pair-img-1"])
    })
  })

  it("discards the synthetic remote row from its captured connector-private cache after scope changes", async () => {
    const connector = "connector-private-retire"
    activeThreadIdAccessor = () => connector
    const get = renderProvider()
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))

    get().addCommandMessage(
      [{ type: "text", content: "Private connector prompt" }],
      connector,
      "priv-turn-1"
    )
    flush()
    get().startRemoteStream(connector, "Private connector prompt", "", {
      turnID: "priv-turn-1",
      streamID: "priv-stream-1",
    })
    flush()

    const durableResponse = {
      items: [
        {
          id: "pair-priv-1",
          input: [{ type: "text", content: "Private connector prompt" }],
          output: [{ type: "text", content: "Private answer" }],
          timestamp: new Date().toISOString(),
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ],
      nextCursor: "",
    }
    fetchMock.mockResolvedValue(durableResponse)

    // Disable connector-private history before durable completion retires the stream.
    get().setConnectorPrivateHistory(connector, false)
    flush()
    get().confirmRemoteStreamCompletion(connector, "", {
      turnID: "priv-turn-1",
      streamID: "priv-stream-1",
    })
    flush()

    await vi.waitFor(() => expect(get().streamingAssistant()).toBeNull())

    // Re-enabling connector-private history must not resurrect the synthetic remote row.
    get().setConnectorPrivateHistory(connector, true)
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-priv-turn-1")
      ).toBe(false)
    )
  })

  it("keeps an unassociated queue bubble when completion has no saved-pair identity", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(true))
    get().addCommandMessage(
      [{ type: "text", content: "Queued while running" }],
      "main",
      "queue-turn-3"
    )
    flush()

    get().startRemoteStream(
      "main",
      harnessPrompt("Unrelated task work"),
      "",
      routerIdentity("router-stream-3")
    )
    flush()

    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(
      expect.arrayContaining(["remote-queue-turn-3", "remote-router-stream-3"])
    )
    get().confirmRemoteStreamCompletion("main", "", { turnID: "queue-turn-3" })
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .some((message) => message.id === "remote-queue-turn-3")
      ).toBe(true)
    )
  })

  it("adopts the exact queued row the server marked running", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "First queued" }],
      "main",
      "identified-row"
    )
    flush()
    get().addCommandMessage(
      [{ type: "text", content: "Other queued" }],
      "main",
      "other-row"
    )
    flush()
    get().markCommandMessageRunning("main", "", "identified-row")
    flush()
    get().startRemoteStream(
      "main",
      harnessPrompt("First queued"),
      "",
      routerIdentity("identified-stream")
    )
    flush()
    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(
      expect.arrayContaining(["remote-other-row", "remote-identified-stream"])
    )
    expect(
      get()
        .messages()
        .some((message) => message.id === "remote-identified-row")
    ).toBe(false)
    // A delayed duplicate running event cannot arm a later unrelated turn.
    get().markCommandMessageRunning("main", "", "identified-row")
    flush()
    get().startRemoteStream(
      "main",
      harnessPrompt("Unrelated work"),
      "",
      routerIdentity("another-stream")
    )
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === "remote-other-row")
    ).toBe(true)
  })

  it("keeps ambiguous waiting bubbles even when a later fetch has an unrelated saved pair", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "First queued" }],
      "main",
      "queue-turn-a"
    )
    flush()
    get().addCommandMessage(
      [{ type: "text", content: "Second queued" }],
      "main",
      "queue-turn-b"
    )
    flush()
    const identity = routerIdentity("router-stream-a")
    get().startRemoteStream("main", harnessPrompt("First queued"), "", identity)
    flush()
    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(
      expect.arrayContaining(["remote-queue-turn-a", "remote-queue-turn-b"])
    )
    get().finishRemoteStream("main", "router-pair-a", "", identity)
    flush()

    fetchMock.mockResolvedValue({
      items: [
        {
          id: "router-pair-a",
          sourceContext: routerSourceContext,
          input: [{ type: "text", content: harnessPrompt("First queued") }],
          output: [{ type: "text", content: "Done" }],
          timestamp: new Date().toISOString(),
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ],
      nextCursor: "",
    })
    get().confirmRemoteStreamCompletion("main", "", { turnID: "queue-turn-a" })
    flush()

    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
          .sort()
      ).toEqual(["remote-queue-turn-a", "remote-queue-turn-b", "router-pair-a"])
    )
  })

  it("does not render a live Router turn's partial recorded pair beside it", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const key = ["conversations", "user-1", "", "main"]
    const pair = (id: string, prompt: string) => ({
      id,
      sourceContext: routerSourceContext,
      input: [{ type: "text" as const, content: harnessPrompt(prompt) }],
      output: [{ type: "text" as const, content: `${id} output` }],
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    // An earlier turn with the very same prompt stays: it predates the stream.
    queryClient.setQueryData(key, {
      pages: [
        { items: [pair("router-pair-earlier", "Run it")], nextCursor: "" },
      ],
      pageParams: [""],
    })
    flush()
    const identity = routerIdentity("router-stream-live")
    get().startRemoteStream("main", "Run it", "", identity)
    flush()

    // The backend publishes the exact saved pair, independent of wrapped text.
    get().setRemotePairID("main", "router-pair-live", "", identity)
    flush()
    // A refetch mid-run (a socket reconnect) loads the partial recorded pair.
    queryClient.setQueryData(key, {
      pages: [
        {
          items: [
            pair("router-pair-live", "Run it"),
            pair("router-pair-earlier", "Run it"),
          ],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })
    flush()

    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).toEqual(["remote-router-stream-live", "router-pair-earlier"])
    )

    get().finishRemoteStream("main", "router-pair-live", "", identity)
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).toEqual(["router-pair-live", "router-pair-earlier"])
    )
  })

  it("does not hide a different Router pair whose prompt contains the live text", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const identity = routerIdentity("substring-live")
    get().startRemoteStream("main", "Run it", "", identity)
    flush()
    queryClient.setQueryData(["conversations", "user-1", "", "main"], {
      pages: [
        {
          items: [
            {
              id: "unrelated-pair",
              sourceContext: routerSourceContext,
              input: [
                {
                  type: "text",
                  content: harnessPrompt("Run it later, after review"),
                },
              ],
              output: [{ type: "text", content: "Other task" }],
              timestamp: new Date(),
              score: 0,
              vector_distance: 0,
              depth: 0,
            },
          ],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).toEqual(
        expect.arrayContaining(["remote-substring-live", "unrelated-pair"])
      )
    )
  })

  it("does not let a failed unstarted queue row claim a later unrelated stream", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "Failed before stream" }],
      "main",
      "failed-row"
    )
    flush()
    get().markCommandMessageRunning("main", "", "failed-row")
    flush()
    get().settleUnstartedRemoteStream("main", "", "failed-row")
    flush()
    get().startRemoteStream(
      "main",
      harnessPrompt("Different task"),
      "",
      routerIdentity("later-stream")
    )
    flush()
    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(
      expect.arrayContaining(["remote-failed-row", "remote-later-stream"])
    )
  })

  it("settles a follow-up's placeholder when its row ends before streaming", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "Stopped early" }],
      "main",
      "queue-turn-stopped"
    )
    flush()
    get().startRemoteStream("main", "Stopped early", "", {
      turnID: "queue-turn-stopped",
    })
    flush()
    expect(get().isSessionStreaming("main")).toBe(true)

    get().settleUnstartedRemoteStream("main", "", "queue-turn-stopped")
    flush()

    expect(get().isSessionStreaming("main")).toBe(false)
    expect(get().streamingAssistant()).toBeNull()
  })

  it("drops a stopped follow-up's unanswered bubble with its placeholder", async () => {
    // Observed on a preview: after Stop before the run streamed, the
    // follow-up's `remote-*` bubble stayed until a reload, which shows nothing
    // for a turn that never ran.
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const bubbleID = get().addCommandMessage(
      [{ type: "text", content: "Stopped early" }],
      "main",
      "queue-turn-canceled"
    )
    get().startRemoteStream("main", "Stopped early", "", {
      turnID: "queue-turn-canceled",
    })
    flush()
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).toContain(bubbleID)
    )

    get().settleUnstartedRemoteStream("main", "", "queue-turn-canceled", {
      canceled: true,
    })
    flush()

    expect(get().isSessionStreaming("main")).toBe(false)
    await vi.waitFor(() =>
      expect(
        get()
          .messages()
          .map((message) => message.id)
      ).not.toContain(bubbleID)
    )
  })

  it.each([true, false])(
    "retains submission-time Code ownership when a canceled queue row has no registry hint: %s",
    async (codeTask) => {
      const get = renderProvider()
      await vi.waitFor(() => expect(get().isLoading()).toBe(false))
      const bubbleID = get().addCommandMessage(
        [{ type: "text", content: "Stopped early" }],
        "main",
        "unregistered-cancel",
        { codeTask }
      )
      get().startRemoteStream("main", "Stopped early", "", {
        turnID: "unregistered-cancel",
      })
      flush()
      get().settleUnstartedRemoteStream("main", "", "unregistered-cancel", {
        canceledQueueRow: true,
      })
      flush()
      expect(get().isSessionStreaming("main")).toBe(false)
      await vi.waitFor(() => {
        const ids = get()
          .messages()
          .map((message) => message.id)
        if (codeTask) expect(ids).not.toContain(bubbleID)
        else expect(ids).toContain(bubbleID)
      })
    }
  )
  it("keeps a failed follow-up's bubble for its failure to explain", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const bubbleID = get().addCommandMessage(
      [{ type: "text", content: "Failed early" }],
      "main",
      "queue-turn-failed"
    )
    get().startRemoteStream("main", "Failed early", "", {
      turnID: "queue-turn-failed",
    })
    flush()

    get().settleUnstartedRemoteStream("main", "", "queue-turn-failed")
    flush()

    expect(get().isSessionStreaming("main")).toBe(false)
    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toContain(bubbleID)
  })

  it("leaves a started stream to its own terminal frame", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().startRemoteStream("main", "Started", "", {
      streamID: "stream-started",
      turnID: "queue-turn-started",
    })
    flush()

    get().settleUnstartedRemoteStream("main", "", "queue-turn-started")
    flush()

    expect(get().isSessionStreaming("main")).toBe(true)
    get().clearRemoteStream("main")
    flush()
  })

  it("keeps a plain send's bubble when another chat turn takes the thread", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const bubbleID = get().addCommandMessage(
      [{ type: "text", content: "Plain send" }],
      "main",
      "queue-turn-plain"
    )
    get().startRemoteStream("main", "Plain send", "", {
      turnID: "queue-turn-plain",
    })
    flush()

    // Not a Router turn: no inference provenance.
    get().startRemoteStream("main", "Another turn", "", {
      streamID: "stream-other",
      turnID: "turn-other",
    })
    flush()

    expect(
      get()
        .messages()
        .map((message) => message.id)
    ).toEqual(expect.arrayContaining([bubbleID, "remote-turn-other"]))
  })
})

describe("Android moderation reveal", () => {
  it("keeps terminal token usage after text that is still being revealed", () => {
    vi.useFakeTimers()
    const get = renderProvider()
    const response =
      "Hey Nick, good to hear from you again. Want another story tonight?"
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
    flush()
    get().addPendingModerationResponse(response)
    flush()
    get().approvePendingModerationResponse(response)
    flush()

    // Let the first moderation-safe chunk render, then deliver the terminal
    // usage event while the rest of the response is still queued for reveal.
    vi.advanceTimersByTime(45)
    flush()
    expect(get().streamingAssistant()!.output[0]?.content).not.toBe(response)
    get().setTokenUsage(usage)
    flush()
    vi.advanceTimersByTime(1_000)
    flush()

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
    flush()

    // The just-sent message is now visible, so hasContent (messages().length > 0)
    // is satisfied and ChatFeed renders the list instead of the empty-state.
    flush()
    const visible = get().messages()
    expect(visible.length).toBeGreaterThan(0)
    expect(visible.some((m) => m.id === pairId)).toBe(true)
    const sent = visible.find((m) => m.id === pairId)
    expect(sent?.input).toEqual([{ type: "text", content: "hello" }])
  })
})

describe("conversation start on a turn sent from Home", () => {
  const input = [{ type: "text" as const, content: "continue the trip" }]
  const start = (id: string) => renderedMessage(id)?.metadata?.conversationStart
  let get: () => ConversationContext
  const renderedMessage = (id: string) =>
    get()
      .messages()
      .find((message) => message.id === id)

  it("marks the optimistic row, and leaves an ordinary turn unmarked", () => {
    get = renderProvider()

    const marked = get().addOptimisticMessage(input, "main", "", {
      conversationStart: "home",
    })

    flush()
    expect(start(marked)).toBe("home")
    expect(
      get()
        .messages()
        .filter((message) => message.metadata !== undefined)
    ).toHaveLength(1)
  })

  it("keeps the mark when a cold thread's history replaces the cache mid-turn", async () => {
    get = renderProvider()
    const pendingId = get().addOptimisticMessage(input, "main", "", {
      conversationStart: "home",
    })
    flush()

    // Opening an existing chat for the first time fetches its history, and
    // that answer does not contain the pair still being written. The pending
    // row is then rebuilt from the in-flight turn, which must still know where
    // the conversation began or the divider vanishes while the reply streams.
    queryClient.setQueryData(["conversations", "user-1", "", "main"], {
      pages: [
        {
          items: [
            {
              id: "pair-earlier",
              timestamp: new Date("2026-09-01T10:00:00Z"),
              input: [{ type: "text", content: "earlier" }],
              output: [],
            },
          ],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })
    flush()

    await waitFor(() => expect(renderedMessage("pair-earlier")).toBeDefined())
    expect(start(pendingId)).toBe("home")
  })

  it("carries a command turn's mark onto the stream that follows it", () => {
    get = renderProvider()

    const commandId = get().addCommandMessage(input, "main", "turn-home", {
      conversationStart: "home",
    })
    get().startRemoteStream("main", "continue the trip", "", {
      turnID: "turn-home",
    })
    flush()

    expect(commandId).toBe("remote-turn-home")
    expect(get().streamingAssistant()?.pendingMessageId).toBe(commandId)
    expect(start(commandId)).toBe("home")

    // A plain command turn stays unmarked.
    get().addCommandMessage(input, "thread-b", "turn-plain")
    flush()
    expect(
      get()
        .messages()
        .filter((message) => message.metadata !== undefined)
    ).toHaveLength(1)
  })
})

describe("scoped optimistic rollback", () => {
  it("removes only the captured thread while another thread owns the active stream", () => {
    const get = renderProvider()
    const original = get().addOptimisticMessage(
      [{ type: "text", content: "Old prompt" }],
      "thread-a"
    )
    flush()
    get().addOptimisticMessage(
      [{ type: "text", content: "New prompt" }],
      "thread-b"
    )
    flush()
    const newerDraft = {
      messageText: "New rollback",
      images: [],
      documents: [],
      audios: [],
    }
    get().setRollbackData(newerDraft)
    flush()
    get().rollbackOptimisticMessage({
      uid: "user-1",
      accountVersion: 0,
      sessionId: "thread-a",
      graphID: "",
      pendingMessageID: original,
    })
    flush()
    expect(get().isSessionStreaming("thread-a")).toBe(false)
    expect(get().isSessionStreaming("thread-b")).toBe(true)
    expect(get().rollbackOptimisticMessage()).toEqual(newerDraft)
    flush()
  })

  it("ignores a prior pair when a newer pair now owns the same thread", () => {
    const get = renderProvider()
    const clock = vi.spyOn(Date, "now")
    clock.mockReturnValueOnce(1000)
    const oldID = get().addOptimisticMessage(
      [{ type: "text", content: "Old" }],
      "main"
    )
    flush()
    clock.mockReturnValueOnce(2000)
    const currentID = get().addOptimisticMessage(
      [{ type: "text", content: "Current" }],
      "main"
    )
    flush()
    clock.mockRestore()
    get().rollbackOptimisticMessage({
      uid: "user-1",
      accountVersion: 0,
      sessionId: "main",
      graphID: "",
      pendingMessageID: oldID,
    })
    flush()
    expect(get().streamingAssistant()?.pendingMessageId).toBe(currentID)
  })

  it.each([
    { uid: "previous-account", accountVersion: 0, graphID: "" },
    { uid: "user-1", accountVersion: -1, graphID: "" },
    { uid: "user-1", accountVersion: 0, graphID: "other-graph" },
  ])("rejects mismatched principal or graph %j", (owner) => {
    const get = renderProvider()
    const pendingMessageID = get().addOptimisticMessage(
      [{ type: "text", content: "Current" }],
      "main"
    )
    flush()
    get().rollbackOptimisticMessage({
      ...owner,
      sessionId: "main",
      pendingMessageID,
    })
    flush()
    expect(get().streamingAssistant()?.pendingMessageId).toBe(pendingMessageID)
  })

  it("refreshes the conversation's other cached views after a rollback", () => {
    const get = renderProvider()
    const owner = ["conversations", "user-1", "", "main"] as const
    const sibling = [...owner, "connector-private"] as const
    const pendingMessageID = get().addOptimisticMessage(
      [{ type: "text", content: "Canceled" }],
      "main"
    )
    flush()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    get().rollbackOptimisticMessage({
      uid: "user-1",
      accountVersion: 0,
      sessionId: "main",
      graphID: "",
      pendingMessageID,
    })
    flush()
    const refresh = invalidate.mock.calls
      .map(([filters]) => filters)
      .find(
        (filters) =>
          JSON.stringify(filters?.queryKey) === JSON.stringify(owner) &&
          filters?.predicate
      )
    expect(refresh).toBeDefined()
    const entry = (queryKey: readonly string[]) =>
      ({ queryKey }) as unknown as Parameters<
        NonNullable<NonNullable<typeof refresh>["predicate"]>
      >[0]
    expect(refresh?.predicate?.(entry(sibling))).toBe(true)
    expect(refresh?.predicate?.(entry(owner))).toBe(false)
  })

  it("does not clear an unrelated stream when the failing send never created a pair", () => {
    const get = renderProvider()
    const pendingMessageID = get().addOptimisticMessage(
      [{ type: "text", content: "Current" }],
      "main"
    )
    flush()
    get().rollbackOptimisticMessage({
      uid: "user-1",
      accountVersion: 0,
      sessionId: "main",
      graphID: "",
      pendingMessageID: "",
    })
    flush()
    expect(get().streamingAssistant()?.pendingMessageId).toBe(pendingMessageID)
  })
})

it.each(["absent", "denied"])(
  "resets confirmed command state when tab storage is %s",
  async (mode) => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const id = get().addCommandMessage(
      [{ type: "text", content: "Reset this confirmed input" }],
      "main",
      `reset-storage-${mode}`,
      { codeTask: true }
    )
    flush()
    expect(
      get()
        .messages()
        .some((message) => message.id === id)
    ).toBe(true)
    const storage = sessionStorage
    vi.stubGlobal(
      "sessionStorage",
      mode === "absent"
        ? undefined
        : new Proxy(storage, {
            get() {
              throw new Error("denied")
            },
          })
    )
    try {
      expect(() => resetPendingCommandMessagesForTesting()).not.toThrow()
      // The confirmed row is also written to the conversation cache (by design);
      // drop it so the assertion isolates the reset command bridge.
      queryClient.removeQueries({ queryKey: ["conversations"] })
      flush()
      expect(
        get()
          .messages()
          .some((message) => message.id === id)
      ).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

describe("causal retired Router body observations", () => {
  const session = "external:inference-causal-body"
  const first = {
    streamID: "causal-first-stream",
    turnID: "causal-first-turn",
    sourceContext: JSON.stringify({ v: 1, kind: "chat", model: "test-model" }),
  }
  const second = {
    streamID: "causal-second-stream",
    turnID: "causal-second-turn",
    sourceContext: first.sourceContext,
  }
  const pair = (text: string) => ({
    id: "causal-pair",
    source: "inference:ditto-code",
    sourceContext: first.sourceContext,
    authorUID: "canonical-author",
    metadata: { serverProof: true },
    input: [{ type: "text", content: "First question" }],
    output: [{ type: "text", content: text }],
    timestamp: new Date(),
    score: 0,
    vector_distance: 0,
    depth: 0,
  })
  it.each(
    ["stream-later", "canonical-later", "delayed-old-read"].flatMap((order) =>
      [false, true].map((fixed) => [order, fixed] as const)
    )
  )(
    "orders exact Router output observations (%s, fixed clock=%s)",
    async (order, fixed) => {
      const clock = fixed
        ? vi.spyOn(Date, "now").mockReturnValue(1792780000000)
        : undefined
      try {
        const [thread, setThread] = createSignal<string | null>("other-thread")
        activeThreadIdAccessor = thread
        const get = renderProvider()
        await waitFor(() =>
          expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
        )
        get().startRemoteStream(session, "First question", "", first)
        flush()
        get().appendRemoteStream(session, "Partial", "", first)
        flush()
        get().setRemotePairID(session, "causal-pair", "", first)
        flush()
        let resolveOld!: (data: unknown) => void
        if (order === "delayed-old-read")
          fetchMock.mockImplementation(
            () =>
              new Promise((resolve) => {
                resolveOld = resolve
              })
          )
        else
          fetchMock.mockResolvedValue({
            items: [pair("Partial")],
            nextCursor: "",
          })
        setThread(session)
        flush()
        if (order === "delayed-old-read")
          await waitFor(() => expect(resolveOld).toBeTypeOf("function"))
        else
          await waitFor(() =>
            expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
          )
        if (order !== "canonical-later") {
          get().appendRemoteStream(session, " plus complete answer", "", first)
          flush()
          get().addRemoteToolCallProgress(
            session,
            { id: "causal-tool", name: "test_tool", arguments: "{}" },
            "",
            first
          )
          flush()
        }
        get().startRemoteStream(session, "Second question", "", second)
        flush()
        get().appendRemoteStream(session, "Current B progress", "", second)
        flush()
        if (order === "delayed-old-read") {
          resolveOld({ items: [pair("Partial")], nextCursor: "" })
          await waitFor(() =>
            expect(
              queryClient
                .getQueryData<{ pages: { items: { id: string }[] }[] }>([
                  "conversations",
                  "user-1",
                  "",
                  session,
                ])
                ?.pages.flatMap((page) => page.items)
                .some((row) => row.id === "causal-pair")
            ).toBe(true)
          )
        }
        if (order === "canonical-later") {
          // This actual later answer is SHORTER than the older stream snapshot.
          fetchMock.mockResolvedValue({
            items: [pair("Final")],
            nextCursor: "",
          })
          await get().refetch()
          // Metadata-only replay and pair-created must not invent new content.
          get().startRemoteStream(session, "Second question", "", second)
          flush()
          get().setRemotePairID(session, "causal-pair", "", first)
          flush()
        }
        const expected =
          order === "canonical-later" ? "Final" : "Partial plus complete answer"
        const check = () => {
          const rows = get()
            .messages()
            .filter(
              (row) =>
                row.id === "causal-pair" ||
                row.id === "remote-causal-first-turn"
            )
          expect(rows).toHaveLength(1)
          expect(
            rows[0].output?.find((part) => part.type === "text")?.content
          ).toBe(expected)
          if (order !== "canonical-later")
            expect(
              rows[0].output?.some(
                (part) =>
                  part.type === "tool_call" &&
                  part.toolCall?.id === "causal-tool"
              )
            ).toBe(true)
          expect(rows[0].sourceContext).toBe(first.sourceContext)
          expect(rows[0].metadata).toEqual({ serverProof: true })
          expect(rows[0].authorUID).toBe("canonical-author")
          expect(get().streamingAssistant()?.pendingMessageId).toBe(
            "remote-causal-second-turn"
          )
          expect(get().streamingAssistant()?.output).toEqual([
            { type: "text", content: "Current B progress" },
          ])
        }
        check()
        fetchMock.mockRejectedValue(
          new Error("Synthetic offline after observed canonical")
        )
        get().finishRemoteStream(session, "causal-pair", "", first)
        flush()
        check()
      } finally {
        clock?.mockRestore()
      }
    }
  )
  it.each(["tail-read", "manual-clone", "query-recreate"])(
    "does not mint newer head body proof from %s",
    async (action) => {
      const [thread, setThread] = createSignal<string | null>("other-thread")
      activeThreadIdAccessor = thread
      const get = renderProvider()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().startRemoteStream(session, "First question", "", first)
      flush()
      get().appendRemoteStream(session, "Partial", "", first)
      flush()
      get().setRemotePairID(session, "causal-pair", "", first)
      flush()
      fetchMock.mockResolvedValue({
        items: [pair("Partial")],
        nextCursor: "older-cursor",
      })
      setThread(session)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().appendRemoteStream(session, " plus complete answer", "", first)
      flush()
      get().startRemoteStream(session, "Second question", "", second)
      flush()
      const key = ["conversations", "user-1", "", session]
      if (action === "tail-read") {
        fetchMock.mockResolvedValue({
          items: [{ ...pair("Older other row"), id: "other-pair" }],
          nextCursor: "",
        })
        await get().fetchNextPage()
        expect(
          new URL(
            (fetchMock.mock.calls.at(-1)![0] as () => string)(),
            "https://example.test"
          ).searchParams.get("cursor")
        ).toBe("older-cursor")
      } else {
        const prior = queryClient.getQueryData<{
          pages: { items: ReturnType<typeof pair>[]; nextCursor: string }[]
          pageParams: unknown[]
        }>(key)!
        if (action === "query-recreate") {
          fetchMock.mockImplementation(() => new Promise(() => {}))
          queryClient.removeQueries({ queryKey: key, exact: true })
          flush()
        }
        queryClient.setQueryData(key, {
          ...prior,
          pages: prior.pages.map((page) => ({
            ...page,
            items: page.items.map((row) => ({ ...row })),
          })),
        })
        flush()
      }
      const output = () =>
        get()
          .messages()
          .find(
            (row) =>
              row.id === "causal-pair" || row.id === "remote-causal-first-turn"
          )?.output
      expect(output()?.find((part) => part.type === "text")?.content).toBe(
        "Partial plus complete answer"
      )
      fetchMock.mockRejectedValue(new Error("Synthetic offline"))
      get().finishRemoteStream(session, "causal-pair", "", first)
      flush()
      expect(output()?.find((part) => part.type === "text")?.content).toBe(
        "Partial plus complete answer"
      )
    }
  )
  it("drops retired body observations on account-state reset", async () => {
    const [version, setVersion] = createSignal(0)
    const [principal, setPrincipal] = createSignal({ uid: "user-1" })
    authMocks.version = version
    authMocks.user = principal
    activeThreadIdAccessor = () => session
    const get = renderProvider()
    await waitFor(() =>
      expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
    )
    get().startRemoteStream(session, "First question", "", first)
    flush()
    get().appendRemoteStream(session, "Owned old answer", "", first)
    flush()
    get().startRemoteStream(session, "Second question", "", second)
    flush()
    setPrincipal({ uid: "user-2" })
    flush()
    setVersion(1)
    flush()
    await waitFor(() => expect(get().streamingAssistant()).toBeNull())
    expect(
      get()
        .messages()
        .some((row) => row.id === "remote-causal-first-turn")
    ).toBe(false)
    get().finishRemoteStream(session, "causal-pair", "", first)
    flush()
    expect(
      get()
        .messages()
        .some((row) =>
          row.output?.some((part) => part.content === "Owned old answer")
        )
    ).toBe(false)
  })
})

describe("retired remote turn ordering", () => {
  const session = "external:inference-retired-order"
  const identity = (index: number) => ({
    streamID: `order-stream-${index}`,
    turnID: `order-turn-${index}`,
  })
  const ordinaryKey = ["conversations", "user-1", "", session]
  it.each(
    [2, 3, 4].flatMap((count) =>
      [false, true].flatMap((native) =>
        [false, true].map((completes) => [count, native, completes] as const)
      )
    )
  )(
    "keeps %i consecutive turns in place (native=%s, latest completes=%s)",
    async (count, native, completes) => {
      const clock = vi.spyOn(Date, "now").mockReturnValue(1792780000000)
      try {
        activeThreadIdAccessor = () => session
        const get = renderProvider()
        if (native) get().setConnectorPrivateHistory(session, true)
        flush()
        await waitFor(() =>
          expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
        )
        for (let index = 1; index <= count; index++) {
          get().startRemoteStream(
            session,
            `Question ${index}`,
            "",
            identity(index)
          )
          flush()
          get().appendRemoteStream(
            session,
            `Answer ${index}`,
            "",
            identity(index)
          )
          flush()
        }
        fetchMock.mockRejectedValue(
          new Error("Synthetic offline after consecutive starts")
        )
        const expected = Array.from(
          { length: count },
          (_, index) => `Question ${count - index}`
        )
        const check = () =>
          expect(
            get()
              .messages()
              .map((row) => row.input?.[0]?.content)
          ).toEqual(expected)
        check()
        if (completes) {
          get().finishRemoteStream(
            session,
            `order-pair-${count}`,
            "",
            identity(count)
          )
          flush()
          // Check both before and after the deferred synthetic-ID swap.
          check()
          await waitFor(() =>
            expect(
              get()
                .messages()
                .some((row) => row.id === `order-pair-${count}`)
            ).toBe(true)
          )
          check()
          for (let index = 1; index < count; index++) {
            get().finishRemoteStream(
              session,
              `order-pair-${index}`,
              "",
              identity(index)
            )
            flush()
            check()
          }
          await waitFor(() =>
            expect(
              get()
                .messages()
                .every((row) => row.id.startsWith("order-pair-"))
            ).toBe(true)
          )
          check()
        }
      } finally {
        clock.mockRestore()
      }
    }
  )
  it.each(
    [false, true].flatMap((nativeOrigin) =>
      [false, true].map((known) => [nativeOrigin, known] as const)
    )
  )(
    "places missing older turn below its exact successor (native origin=%s, successor receipt=%s)",
    async (nativeOrigin, known) => {
      activeThreadIdAccessor = () => session
      const get = renderProvider()
      if (nativeOrigin) get().setConnectorPrivateHistory(session, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().startRemoteStream(session, "Question 1", "", identity(1))
      flush()
      get().appendRemoteStream(session, "Answer 1", "", identity(1))
      flush()
      get().setConnectorPrivateHistory(session, !nativeOrigin)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().startRemoteStream(session, "Question 2", "", identity(2))
      flush()
      get().appendRemoteStream(session, "Answer 2", "", identity(2))
      flush()
      const owner = nativeOrigin
        ? [...ordinaryKey, "connector-private"]
        : ordinaryKey
      // The inactive first view can be garbage-collected. Its older snapshot
      // still has exact identity but no cache neighbor shared with this view.
      queryClient.removeQueries({ queryKey: owner, exact: true })
      flush()
      fetchMock.mockRejectedValue(new Error("Synthetic offline after owner GC"))
      if (known)
        get().finishRemoteStream(session, "order-pair-2", "", identity(2))
      else get().confirmRemoteStreamCompletion(session, "", identity(2))
      const check = () => {
        const rows = get().messages()
        expect(rows.map((row) => row.input?.[0]?.content)).toEqual([
          "Question 2",
          "Question 1",
        ])
        expect(
          rows.find((row) => row.input?.[0]?.content === "Question 1")?.output
        ).toEqual([{ type: "text", content: "Answer 1" }])
      }
      check()
      if (known)
        await waitFor(() => expect(get().messages()[0].id).toBe("order-pair-2"))
      get().finishRemoteStream(session, "order-pair-1", "", identity(1))
      flush()
      check()
      await waitFor(() => expect(get().messages()[1].id).toBe("order-pair-1"))
      check()
    }
  )
})

describe("thread-wide conversation invalidation", () => {
  const session = "external:groupme-invalidation"
  const ordinary = ["conversations", "user-1", "", session]
  const filtered = [...ordinary, "connector-private"]
  const row = (id: string) => ({
    id,
    input: [{ type: "text", content: id }],
    output: [],
    timestamp: new Date(0),
    score: 0,
    vector_distance: 0,
    depth: 0,
  })
  const cache = (id: string) => ({
    pages: [{ items: [row(id)], nextCursor: "" }],
    pageParams: [""],
  })
  it.each([false, true])(
    "refreshes the other projection after a thread event (native selected=%s)",
    async (native) => {
      activeThreadIdAccessor = () => session
      let rows = [row("old")]
      fetchMock.mockImplementation(async () => ({
        items: rows,
        nextCursor: "",
      }))
      const get = renderProvider()
      const ids = () =>
        get()
          .messages()
          .map((message) => message.id)
      await waitFor(() => expect(ids()).toEqual(["old"]))
      get().setConnectorPrivateHistory(session, true)
      flush()
      await waitFor(() =>
        expect(queryClient.getQueryState(filtered)?.fetchStatus).toBe("idle")
      )
      await waitFor(() => expect(ids()).toEqual(["old"]))
      if (!native) get().setConnectorPrivateHistory(session, false)
      flush()
      await waitFor(() => expect(get().isLoading()).toBe(false))
      const unrelated = [
        ["conversations", "user-1-other", "", session],
        ["conversations", "user-1", "other-graph", session],
        ["conversations", "user-1", "", `${session}-other`],
      ]
      for (const key of unrelated)
        for (const variant of [key, [...key, "connector-private"]])
          queryClient.setQueryData(variant, cache("untouched"))
      flush()
      rows = [row("new"), row("old")]
      const before = fetchMock.mock.calls.length
      await get().invalidateConversation(session, "")
      await waitFor(() => expect(ids()).toEqual(["new", "old"]))
      expect(fetchMock.mock.calls.length).toBe(before + 1)
      const inactive = native ? ordinary : filtered
      expect(queryClient.getQueryState(inactive)?.isInvalidated).toBe(true)
      for (const key of unrelated)
        for (const variant of [key, [...key, "connector-private"]]) {
          expect(queryClient.getQueryState(variant)?.isInvalidated).toBe(false)
          expect(queryClient.getQueryData(variant)).toEqual(cache("untouched"))
        }
      get().setConnectorPrivateHistory(session, !native)
      flush()
      await waitFor(() => expect(ids()).toEqual(["new", "old"]))
      await waitFor(() =>
        expect(queryClient.getQueryState(inactive)?.fetchStatus).toBe("idle")
      )
      expect(fetchMock.mock.calls.length).toBe(before + 2)
      const request = new URL(
        (fetchMock.mock.calls.at(-1)![0] as () => string)(),
        "https://example.test"
      )
      expect(request.searchParams.get("excludeConnectorBatches")).toBe(
        native ? null : "true"
      )
    }
  )
  it("limits an explicit background-graph invalidation to its exact UID, graph and session", async () => {
    activeThreadIdAccessor = () => session
    const get = renderProvider()
    await waitFor(() =>
      expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
    )
    const target = [
      "conversations",
      "user-1",
      "background-graph",
      "background-session",
    ]
    const unrelated = [
      ordinary,
      ["conversations", "user-2", "background-graph", "background-session"],
      [
        "conversations",
        "user-1",
        "background-graph-other",
        "background-session",
      ],
      [
        "conversations",
        "user-1",
        "background-graph",
        "background-session-other",
      ],
    ]
    for (const key of [target, ...unrelated])
      for (const variant of [key, [...key, "connector-private"]])
        queryClient.setQueryData(variant, cache("seed"))
    flush()
    const before = fetchMock.mock.calls.length
    await get().invalidateConversation("background-session", "background-graph")
    for (const key of [target, [...target, "connector-private"]])
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
    for (const key of unrelated)
      for (const variant of [key, [...key, "connector-private"]])
        expect(queryClient.getQueryState(variant)?.isInvalidated).toBe(false)
    expect(fetchMock.mock.calls.length).toBe(before)
  })
})

describe("queued command placement beside a running turn", () => {
  const first = { turnID: "queue-order-A" }
  const second = { turnID: "queue-order-B" }
  it.each([
    ["command-thread", false],
    ["external:groupme-queue-order", false],
    ["external:groupme-queue-order", true],
  ] as const)(
    "keeps later queued commands above the answering row (%s, native=%s)",
    async (session, native) => {
      activeThreadIdAccessor = () => session
      const get = renderProvider()
      if (native) get().setConnectorPrivateHistory(session, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().addCommandMessage(
        [{ type: "text", content: "Question A" }],
        session,
        first.turnID
      )
      flush()
      get().startRemoteStream(session, "Question A", "", first)
      flush()
      get().appendRemoteStream(session, "Answer A", "", first)
      flush()
      expect(
        get()
          .messages()
          .map((row) => row.id)
      ).toEqual(["remote-queue-order-A"])
      get().addCommandMessage(
        [{ type: "text", content: "Question B" }],
        session,
        second.turnID
      )
      flush()
      const expectedInputs = ["Question C", "Question B", "Question A"]
      expect(
        get()
          .messages()
          .map((row) => row.id)
      ).toEqual(["remote-queue-order-B", "remote-queue-order-A"])
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Answer A" },
      ])
      get().addCommandMessage(
        [{ type: "text", content: "Question C" }],
        session,
        "queue-order-C"
      )
      flush()
      const check = () =>
        expect(
          get()
            .messages()
            .map((row) => row.input?.[0]?.content)
        ).toEqual(expectedInputs)
      check()
      get().startRemoteStream(session, "Question B", "", second)
      flush()
      get().appendRemoteStream(session, "Answer B", "", second)
      flush()
      check()
      expect(
        get()
          .messages()
          .find((row) => row.id === "remote-queue-order-A")?.output
      ).toEqual([{ type: "text", content: "Answer A" }])
      fetchMock.mockRejectedValue(
        new Error("Synthetic offline during command settlement")
      )
      get().finishRemoteStream(session, "queue-pair-B", "", second)
      flush()
      await waitFor(() =>
        expect(
          get()
            .messages()
            .map((row) => row.id)
        ).toEqual([
          "remote-queue-order-C",
          "queue-pair-B",
          "remote-queue-order-A",
        ])
      )
      check()
      get().finishRemoteStream(session, "queue-pair-A", "", first)
      flush()
      await waitFor(() =>
        expect(
          get()
            .messages()
            .map((row) => row.id)
        ).toEqual(["remote-queue-order-C", "queue-pair-B", "queue-pair-A"])
      )
    }
  )
  it.each([false, true])(
    "keeps a lone running turn and excludes another thread's queue (native=%s)",
    async (native) => {
      const session = "external:groupme-isolated-queue"
      activeThreadIdAccessor = () => session
      const get = renderProvider()
      if (native) get().setConnectorPrivateHistory(session, true)
      flush()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      get().addCommandMessage(
        [{ type: "text", content: "Question A" }],
        session,
        first.turnID
      )
      flush()
      get().startRemoteStream(session, "Question A", "", first)
      flush()
      get().appendRemoteStream(session, "Answer A", "", first)
      flush()
      get().addCommandMessage(
        [{ type: "text", content: "Other question" }],
        "other-session",
        "other-turn"
      )
      flush()
      expect(
        get()
          .messages()
          .map((row) => row.id)
      ).toEqual(["remote-queue-order-A"])
      expect(get().streamingAssistant()?.output).toEqual([
        { type: "text", content: "Answer A" },
      ])
    }
  )
})

describe("owner-cache reactivity while selected projection is pending", () => {
  it("repositions only the missing retired row after an actual owner head read", async () => {
    const session = "external:groupme-owner-dependency"
    activeThreadIdAccessor = () => session
    const ordinary = ["conversations", "user-1", "", session]
    const filtered = [...ordinary, "connector-private"]
    const row = (id: string) => ({
      id,
      input: [{ type: "text", content: id }],
      output: [],
      timestamp: new Date(0),
      score: 0,
      vector_distance: 0,
      depth: 0,
    })
    const anchor = row("known-selected-anchor")
    let phase = "initial"
    fetchMock.mockImplementation(async (path: () => string) => {
      const native =
        new URL(path(), "https://example.test").searchParams.get(
          "excludeConnectorBatches"
        ) === "true"
      if (native && phase === "pending") return new Promise(() => {})
      if (native) return { items: [anchor], nextCursor: "" }
      if (phase === "reordered")
        return {
          items: [
            anchor,
            {
              ...row("owner-pair-A"),
              input: [{ type: "text", content: "Question A" }],
              output: [{ type: "text", content: "Answer A" }],
            },
          ],
          nextCursor: "",
        }
      return { items: [], nextCursor: "" }
    })
    const get = renderProvider()
    await waitFor(() =>
      expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
    )
    const first = { turnID: "owner-order-A" },
      second = { turnID: "owner-order-B" }
    get().startRemoteStream(session, "Question A", "", first)
    flush()
    get().appendRemoteStream(session, "Answer A", "", first)
    flush()
    get().setRemotePairID(session, "owner-pair-A", "", first)
    flush()
    get().setConnectorPrivateHistory(session, true)
    flush()
    await waitFor(() =>
      expect(
        get()
          .messages()
          .some((row) => row.id === anchor.id)
      ).toBe(true)
    )
    get().startRemoteStream(session, "Question B", "", second)
    flush()
    const inputs = () =>
      get()
        .messages()
        .map((row) => row.input?.[0]?.content)
    expect(inputs()).toEqual(["Question B", "Question A", anchor.id])
    phase = "pending"
    void queryClient.resetQueries({ queryKey: filtered, exact: true })
    await waitFor(() =>
      expect(queryClient.getQueryState(filtered)?.status).toBe("pending")
    )
    expect(inputs()).toEqual(["Question B", "Question A", anchor.id])
    phase = "reordered"
    await queryClient.refetchQueries({
      queryKey: ordinary,
      exact: true,
      type: "all",
    })
    expect(
      queryClient
        .getQueryData<{ pages: { items: { id: string }[] }[] }>(ordinary)
        ?.pages[0].items.map((row) => row.id)
    ).toEqual([anchor.id, "owner-pair-A"])
    await waitFor(() =>
      expect(inputs()).toEqual(["Question B", anchor.id, "Question A"])
    )
  })
})

describe("overlapping producers of one persisted remote pair", () => {
  const session = "external:inference-overlapping-producers"
  const ordinary = ["conversations", "user-1", "", session]
  const privateView = [...ordinary, "connector-private"]
  const identity = (id: string) => ({ streamID: id, turnID: id })
  const first = identity("overlap-first")
  const second = identity("overlap-second")
  const current = identity("overlap-current")
  const start = (
    get: () => ConversationContext,
    id: typeof first,
    text: string,
    graph = ""
  ) => {
    get().startRemoteStream(session, "Same prompt", graph, id)
    flush()
    get().appendRemoteStream(session, text, graph, id)
    flush()
  }
  const retiredRows = (get: () => ConversationContext) =>
    get()
      .messages()
      .filter((row) => row.id !== "remote-overlap-current")

  it.each(
    [false, true].flatMap((native) =>
      [false, true].flatMap((latePair) =>
        [false, true].map(
          (newestFirst) => [native, latePair, newestFirst] as const
        )
      )
    )
  )(
    "joins exact aliases across views=%s, late pair=%s, newest terminal first=%s",
    async (native, latePair, newestFirst) => {
      activeThreadIdAccessor = () => session
      const get = renderProvider()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      start(get, first, "First process partial")
      flush()
      if (!latePair) get().setRemotePairID(session, "overlap-pair", "", first)
      flush()
      if (native) {
        get().setConnectorPrivateHistory(session, true)
        flush()
        await waitFor(() =>
          expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
        )
      }
      fetchMock.mockRejectedValue(new Error("Synthetic offline overlap"))
      start(get, second, "Second process later")
      flush()
      get().setRemotePairID(session, "overlap-pair", "", second)
      flush()
      if (!latePair) {
        // The separate live assistant owns this known pair while it runs.
        expect(
          get()
            .messages()
            .map((row) => row.id)
        ).toEqual(["remote-overlap-second"])
        expect(get().streamingAssistant()?.output?.[0]?.content).toBe(
          "Second process later"
        )
      }
      start(get, current, "Current B")
      flush()
      if (latePair) get().setRemotePairID(session, "overlap-pair", "", first)
      flush()
      const check = () => {
        expect(retiredRows(get)).toHaveLength(1)
        expect(retiredRows(get)[0].output?.[0]?.content).toBe(
          "Second process later"
        )
        expect(get().streamingAssistant()?.pendingMessageId).toBe(
          "remote-overlap-current"
        )
      }
      check()
      const terminals = newestFirst ? [second, first] : [first, second]
      for (const terminal of terminals) {
        get().finishRemoteStream(session, "overlap-pair", "", terminal)
        flush()
        check()
        await waitFor(() => expect(retiredRows(get)[0].id).toBe("overlap-pair"))
        check()
      }
      for (const key of [ordinary, privateView]) {
        const data = queryClient.getQueryData<{
          pages: { items: { id: string }[]; nextCursor: string }[]
        }>(key)
        if (!data) continue
        const rows = data.pages.flatMap((page) => page.items)
        expect(rows.filter((row) => row.id === "overlap-pair")).toHaveLength(1)
        expect(
          rows.some((row) =>
            ["remote-overlap-first", "remote-overlap-second"].includes(row.id)
          )
        ).toBe(false)
      }
    }
  )

  it.each(["distinct", "unknown"])(
    "keeps %s pairs separate despite the same prompt",
    async (kind) => {
      activeThreadIdAccessor = () => session
      const get = renderProvider()
      await waitFor(() =>
        expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
      )
      fetchMock.mockRejectedValue(
        new Error("Synthetic offline distinct overlap")
      )
      start(get, first, "First process partial")
      flush()
      if (kind === "distinct")
        get().setRemotePairID(session, "first-pair", "", first)
      flush()
      start(get, second, "Second process later")
      flush()
      if (kind === "distinct")
        get().setRemotePairID(session, "second-pair", "", second)
      flush()
      start(get, current, "Current B")
      flush()
      expect(retiredRows(get).map((row) => row.output?.[0]?.content)).toEqual([
        "Second process later",
        "First process partial",
      ])
    }
  )

  it("retains newer canonical body and provenance when duplicate producers settle", async () => {
    activeThreadIdAccessor = () => session
    const get = renderProvider()
    await waitFor(() =>
      expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
    )
    start(get, first, "First process partial")
    flush()
    get().setRemotePairID(session, "overlap-pair", "", first)
    flush()
    start(get, second, "Second process later")
    flush()
    get().setRemotePairID(session, "overlap-pair", "", second)
    flush()
    start(get, current, "Current B")
    flush()
    const sourceContext = JSON.stringify({
      kind: "chat",
      v: 1,
      model: "server-model",
    })
    fetchMock.mockResolvedValue({
      items: [
        {
          id: "overlap-pair",
          input: [{ type: "text", content: "Canonical prompt" }],
          output: [{ type: "text", content: "Later authoritative answer" }],
          sourceContext,
          authorUID: "canonical-author",
          metadata: { canonical: true },
          timestamp: new Date(),
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ],
      nextCursor: "",
    })
    queryClient.setQueryData(privateView, {
      pages: [{ items: [], nextCursor: "private-owned-cursor" }],
      pageParams: [""],
    })
    flush()
    const read = await get().refetch()
    expect(read.status).toBe("success")
    fetchMock.mockRejectedValue(
      new Error("Synthetic offline canonical overlap")
    )
    for (const terminal of [second, first]) {
      get().finishRemoteStream(session, "overlap-pair", "", terminal)
      flush()
      const row = retiredRows(get)[0]
      expect(retiredRows(get)).toHaveLength(1)
      expect(row.output?.[0]?.content).toBe("Later authoritative answer")
      expect(row.sourceContext).toBe(sourceContext)
      expect(row.metadata).toEqual({ canonical: true })
      expect(row.authorUID).toBe("canonical-author")
    }
    expect(
      queryClient.getQueryData<{ pages: { nextCursor: string }[] }>(ordinary)
        ?.pages[0].nextCursor
    ).toBe("")
    expect(
      queryClient.getQueryData<{ pages: { nextCursor: string }[] }>(privateView)
        ?.pages[0].nextCursor
    ).toBe("private-owned-cursor")
  })

  it("does not join equal pair IDs across graphs or an account reset", async () => {
    const [graph, setGraph] = createSignal("")
    const [version, setVersion] = createSignal(0)
    graphMocks.graph = graph
    authMocks.version = version
    activeThreadIdAccessor = () => session
    const get = renderProvider()
    await waitFor(() =>
      expect(get().hasCachedFeed() && !get().isLoading()).toBe(true)
    )
    start(get, first, "Other graph answer", "other-graph")
    flush()
    get().setRemotePairID(session, "overlap-pair", "other-graph", first)
    flush()
    start(get, current, "Other graph current", "other-graph")
    flush()
    start(get, second, "Selected graph answer")
    flush()
    get().setRemotePairID(session, "overlap-pair", "", second)
    flush()
    start(get, current, "Current B")
    flush()
    expect(retiredRows(get).map((row) => row.output?.[0]?.content)).toEqual([
      "Selected graph answer",
    ])
    setGraph("other-graph")
    flush()
    await waitFor(() =>
      expect(retiredRows(get).map((row) => row.output?.[0]?.content)).toEqual([
        "Other graph answer",
      ])
    )
    setVersion(1)
    flush()
    await waitFor(() => expect(get().streamingAssistant()).toBeNull())
    get().finishRemoteStream(session, "overlap-pair", "other-graph", first)
    flush()
    expect(
      get()
        .messages()
        .some((row) =>
          row.output?.some((part) => part.content === "Selected graph answer")
        )
    ).toBe(false)
  })
})

// FB-79 (ditto-app#3756): the feed jumped and remounted rows while two turns
// streamed into one thread at once.
describe("concurrent turns in one thread", () => {
  const otherDevice = { streamID: "other-stream", turnID: "other-turn" }
  const ids = (get: () => ConversationContext) =>
    get()
      .messages()
      .map((message) => message.id)
  const textOf = (get: () => ConversationContext, id: string) =>
    get()
      .messages()
      .find((message) => message.id === id)
      ?.output?.map((part) => part.content)
      .join("")

  it("keeps another device's live reply drawn while this device's send awaits its acknowledgement", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().startRemoteStream("main", "Asked on the phone", "", otherDevice)
    flush()
    get().appendRemoteStream("main", "Phone reply so far", "", otherDevice)
    flush()
    expect(ids(get)).toContain("remote-other-turn")

    // This device sends while that reply is still streaming.
    get().addSendingCommandMessage(
      [{ type: "text", content: "Asked here" }],
      "main",
      "cmid-fb79"
    )
    flush()

    // The phone's reply was open before the send was drawn, so it cannot be
    // the send's own reply: it stays on screen.
    expect(ids(get)).toContain("sending-cmid-fb79")
    expect(ids(get)).toContain("remote-other-turn")
  })

  it("still holds back a stream that starts after this device's send was drawn", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().addSendingCommandMessage(
      [{ type: "text", content: "Asked here" }],
      "main",
      "cmid-fb79-held"
    )
    flush()
    get().startRemoteStream("main", "Asked here", "", {
      streamID: "own-stream",
      turnID: "own-turn",
    })
    flush()
    expect(ids(get)).toContain("sending-cmid-fb79-held")
    expect(ids(get)).not.toContain("remote-own-turn")
  })

  it("keeps drawing a turn's text after a concurrent turn takes the live slot", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const newer = { streamID: "newer-stream", turnID: "newer-turn" }
    get().startRemoteStream("main", "First", "", otherDevice)
    flush()
    get().appendRemoteStream("main", "First part. ", "", otherDevice)
    flush()
    get().startRemoteStream("main", "Second", "", newer)
    flush()
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      "remote-newer-turn"
    )

    get().appendRemoteStream("main", "Second part.", "", otherDevice)
    get().appendRemoteStream("main", "Newer text", "", newer)
    flush()

    expect(textOf(get, "remote-other-turn")).toBe("First part. Second part.")
    expect(get().streamingAssistant()?.output).toEqual([
      { type: "text", content: "Newer text" },
    ])
    // Its saved pair then carries the whole text it streamed.
    get().finishRemoteStream("main", "other-pair", "", otherDevice)
    flush()
    expect(textOf(get, "other-pair")).toBe("First part. Second part.")
  })

  // FB-135: a connector card streamed after a concurrent turn took the live
  // slot was dropped, so the finished reply showed its text without the card
  // until a later refetch.
  it("keeps drawing a turn's tool calls and cards after a concurrent turn takes the live slot", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const newer = { streamID: "newer-stream", turnID: "newer-turn" }
    get().startRemoteStream("main", "Connect Canva", "", otherDevice)
    flush()
    get().startRemoteStream("main", "Away digest", "", newer)
    flush()
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      "remote-newer-turn"
    )

    const card = JSON.stringify({
      kind: "connector_panel",
      showConnectActions: true,
      apps: [],
    })
    get().addRemoteToolCallProgress(
      "main",
      {
        id: "panel-call",
        name: "present_connector_panel",
        arguments: '{"app_ids":',
      },
      "",
      otherDevice
    )
    get().addRemoteToolCallProgress(
      "main",
      { id: "panel-call", name: "", arguments: '["composio:canva"]}' },
      "",
      otherDevice
    )
    get().addRemoteToolCallCompleted(
      "main",
      { id: "panel-call", name: "present_connector_panel" },
      "",
      otherDevice
    )
    get().addRemoteToolResult(
      "main",
      { id: "panel-call", output: card },
      "",
      otherDevice
    )
    get().appendRemoteStream("main", "Tap Connect.", "", otherDevice)
    flush()

    const expected = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "panel-call",
          name: "present_connector_panel",
          args: '{"app_ids":["composio:canva"]}',
          rawArguments: undefined,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "panel-call", output: card },
      },
      { type: "text", content: "Tap Connect." },
    ]
    const outputOf = (id: string) =>
      get()
        .messages()
        .find((message) => message.id === id)?.output
    expect(outputOf("remote-other-turn")).toEqual(expected)
    // None of it leaks into the turn that holds the live slot.
    expect(get().streamingAssistant()?.output ?? []).toEqual([])
    // The saved pair keeps the card until the authoritative refetch.
    get().finishRemoteStream("main", "other-pair", "", otherDevice)
    flush()
    expect(outputOf("other-pair")).toEqual(expected)
  })

  it("keeps drawing a turn's reasoning after a concurrent turn takes the live slot", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    const newer = { streamID: "newer-stream", turnID: "newer-turn" }
    get().startRemoteStream("main", "First", "", otherDevice)
    flush()
    get().startRemoteStream("main", "Second", "", newer)
    flush()
    get().appendRemoteReasoning("main", "Thinking ", "", otherDevice)
    get().appendRemoteReasoning("main", "it through.", "", otherDevice)
    get().completeRemoteReasoning("main", "", otherDevice)
    flush()
    expect(
      get()
        .messages()
        .find((message) => message.id === "remote-other-turn")?.output
    ).toEqual([
      {
        type: "reasoning",
        content: "Thinking it through.",
        isStreaming: false,
      },
    ])
    expect(get().streamingAssistant()?.output ?? []).toEqual([])
  })

  it("ignores text for a stream it never saw", async () => {
    const get = renderProvider()
    await vi.waitFor(() => expect(get().isLoading()).toBe(false))
    get().startRemoteStream("main", "Live", "", otherDevice)
    flush()
    get().appendRemoteStream("main", "stray", "", {
      streamID: "unknown-stream",
      turnID: "unknown-turn",
    })
    flush()
    expect(ids(get)).not.toContain("remote-unknown-turn")
    expect(get().streamingAssistant()?.output ?? []).toEqual([])
  })

  it("preserves chronological order when a queued turn retires an earlier streaming turn", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-11-28T01:27:00.000Z"))
      const get = renderProvider()
      await vi.waitFor(() => expect(get().isLoading()).toBe(false))

      const turnA = { streamID: "stream-a", turnID: "turn-a" }
      const turnB = { streamID: "stream-b", turnID: "turn-b" }

      // User sends Message A at 01:27 and Ditto starts streaming on it.
      get().addCommandMessage(
        [{ type: "text", content: "Message A" }],
        "turn-a",
        "main"
      )
      get().startRemoteStream("main", "Message A", "", turnA)
      flush()
      get().appendRemoteStream("main", "Thinking on A", "", turnA)
      flush()

      // User queues Message B at 01:40 while A is still streaming.
      vi.setSystemTime(new Date("2026-11-28T01:40:00.000Z"))
      get().addCommandMessage(
        [{ type: "text", content: "Message B" }],
        "turn-b",
        "main"
      )
      flush()

      // At 01:49 Message B starts streaming, retiring Turn A.
      vi.setSystemTime(new Date("2026-11-28T01:49:00.000Z"))
      get().startRemoteStream("main", "Message B", "", turnB)
      flush()

      const oldestFirst = get().messages().slice().reverse()
      const timeline = buildChatTimeline(oldestFirst, [])
      expect(
        timeline.map((entry) =>
          entry.kind === "memory" ? entry.message.id : entry.key
        )
      ).toEqual(["remote-turn-a", "remote-turn-b"])

      // Turn A's retired row kept its original 01:27 send timestamp, not 01:49.
      const rowA = oldestFirst.find((m) => m.id === "remote-turn-a")
      const rowB = oldestFirst.find((m) => m.id === "remote-turn-b")
      expect(rowA?.timestamp?.getTime()).toBeLessThan(
        rowB?.timestamp?.getTime() ?? 0
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps a queued turn below an earlier streaming slot when the active slot falls back from the cache", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-11-28T01:27:00.000Z"))
      const get = renderProvider()
      await vi.waitFor(() => expect(get().isLoading()).toBe(false))

      // Turn A streams from another device (slot-only, not in query cache).
      get().startRemoteStream("main", "Message A", "", {
        streamID: "stream-a",
        turnID: "turn-a",
      })
      flush()

      // At 01:40 this device sends Message B while A is still live.
      vi.setSystemTime(new Date("2026-11-28T01:40:00.000Z"))
      get().addSendingCommandMessage(
        [{ type: "text", content: "Message B" }],
        "main",
        "cmid-b"
      )
      flush()

      // Feed messages are newest-first: [sending-cmid-b, remote-turn-a].
      expect(ids(get)).toEqual(["sending-cmid-b", "remote-turn-a"])
      const timeline = buildChatTimeline(get().messages().slice().reverse(), [])
      expect(
        timeline.map((entry) =>
          entry.kind === "memory" ? entry.message.id : entry.key
        )
      ).toEqual(["remote-turn-a", "sending-cmid-b"])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("isFetching non-holding thread switch", () => {
  beforeEach(() => {
    fetchMock.mockReset()
    activeThreadIdAccessor = () => null
    selectedReadStateAccessor = () => null
    authMocks.user = () => ({ uid: "user-1" })
    graphMocks.graph = () => ""
  })

  afterEach(() => {
    cleanup()
  })

  it("commits thread-switch DOM updates immediately even when an effect reads isFetching() and the new feed is pending", async () => {
    let releaseSecondFeed:
      | ((value: { items: unknown[]; nextCursor: string }) => void)
      | undefined
    fetchMock.mockImplementation((getUrl: string | (() => string)) => {
      const resolvedUrl = typeof getUrl === "function" ? getUrl() : getUrl
      if (resolvedUrl.includes("thread-slow")) {
        return new Promise((resolve) => {
          releaseSecondFeed = resolve
        })
      }
      return Promise.resolve({
        items: [
          {
            id: "pair-main-1",
            prompt: "hi",
            response: "hello",
            timestamp: "2026-11-24T12:00:00Z",
          },
        ],
        nextCursor: "",
      })
    })

    const [threadId, setThreadId] = createSignal<string | null>(null)
    activeThreadIdAccessor = threadId
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let history!: ReturnType<typeof useConversationHistory>

    function Probe() {
      history = useConversationHistory()
      // Mirrors ChatFeed's effect that reads isFetching() / isFetchingNextPage()
      // alongside the active thread key.
      createEffect(
        () =>
          [
            threadId(),
            history.isFetching(),
            history.isFetchingNextPage(),
          ] as const,
        () => {}
      )
      return (
        <output data-testid="active-thread-output">
          {threadId() ?? "main"}
        </output>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <ConversationProvider>
          <Probe />
        </ConversationProvider>
      </QueryClientProvider>
    ))

    await vi.waitFor(() => {
      expect(history.isLoading()).toBe(false)
      expect(history.isFetching()).toBe(false)
    })

    // Switch to an uncached thread whose /conversations fetch has NOT resolved.
    setThreadId("thread-slow")
    flush()

    await vi.waitFor(() => expect(releaseSecondFeed).toBeDefined())
    expect(history.isFetching()).toBe(true)

    // Sibling UI driven by activeThreadId must commit immediately without
    // waiting on the unresolved /conversations request.
    expect(
      document.querySelector('[data-testid="active-thread-output"]')
        ?.textContent
    ).toBe("thread-slow")

    releaseSecondFeed!({ items: [], nextCursor: "" })
    await vi.waitFor(() => expect(history.isFetching()).toBe(false))
  })
})

describe("older-message pagination cancellations and failures", () => {
  const makePageItem = (id: string, isoTime: string) => ({
    id,
    prompt: `Prompt ${id}`,
    response: `Response ${id}`,
    timestamp: isoTime,
  })

  const createDeferred = <T,>() => {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  it("returns false instead of throwing CancelledError when overlapping invalidations cancel an in-flight older-page fetch", async () => {
    const page1 = {
      items: [makePageItem("pair-new", "2026-12-09T10:29:45Z")],
      nextCursor: "cursor-page-2",
    }
    const page2 = {
      items: [makePageItem("pair-old", "2026-12-09T10:20:00Z")],
      nextCursor: "",
    }

    const olderDeferred = createDeferred<typeof page2>()
    const headRefetch1 = createDeferred<typeof page1>()
    const headRefetch2 = createDeferred<typeof page1>()
    let headCallCount = 0
    let olderCallCount = 0

    fetchMock.mockImplementation(
      (getUrl: string | (() => string), options?: { signal?: AbortSignal }) => {
        const url = typeof getUrl === "function" ? getUrl() : getUrl
        if (url.includes("cursor=cursor-page-2")) {
          olderCallCount += 1
          if (olderCallCount === 1) {
            return new Promise((resolve, reject) => {
              options?.signal?.addEventListener("abort", () => {
                reject(new DOMException("Aborted", "AbortError"))
              })
              void olderDeferred.promise.then(resolve, reject)
            })
          }
          return Promise.resolve(page2)
        }
        headCallCount += 1
        if (headCallCount === 1) return Promise.resolve(page1)
        if (headCallCount === 2) return headRefetch1.promise
        if (headCallCount === 3) return headRefetch2.promise
        return Promise.resolve(page1)
      }
    )

    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual(["pair-new"])
    expect(get().hasNextPage()).toBe(true)

    const loadPromise = get().fetchNextPageIfIdle()
    await waitFor(() => expect(olderCallCount).toBe(1))

    // Two overlapping invalidations mirror the 2026-12-09 10:29:48Z sequence
    // (away-digest invalidation + second overlapping refresh): retryer #1 is
    // silently cancelled and returns retryer #2's promise, then retryer #2 is
    // cancelled and rejects fetchNextPage directly with CancelledError.
    const inv1 = queryClient.invalidateQueries({
      queryKey: ["conversations", "user-1"],
    })
    await waitFor(() => expect(headCallCount).toBe(2))
    const inv2 = queryClient.invalidateQueries({
      queryKey: ["conversations", "user-1"],
    })
    await waitFor(() => expect(headCallCount).toBe(3))

    headRefetch2.resolve(page1)
    await Promise.allSettled([inv1, inv2])

    await expect(loadPromise).resolves.toBe(false)
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual(["pair-new"])
    expect(get().hasNextPage()).toBe(true)
    expect(get().hasUnrevealedPages()).toBe(false)

    // Subsequent older-page fetch succeeds from the preserved cursor.
    await expect(get().fetchNextPageIfIdle()).resolves.toBe(true)
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((m) => m.id)
      ).toEqual(["pair-new", "pair-old"])
    )
    expect(olderCallCount).toBe(2)
  })

  it("returns false and keeps visiblePageCount accurate when a single head refresh supersedes fetchNextPage without appending a page", async () => {
    const page1 = {
      items: [makePageItem("pair-new", "2026-12-09T10:29:45Z")],
      nextCursor: "cursor-page-2",
    }
    const page2 = {
      items: [makePageItem("pair-old", "2026-12-09T10:20:00Z")],
      nextCursor: "",
    }
    const olderDeferred = createDeferred<typeof page2>()
    const headRefetch = createDeferred<typeof page1>()
    let headCallCount = 0
    let olderCallCount = 0

    fetchMock.mockImplementation((getUrl: string | (() => string)) => {
      const url = typeof getUrl === "function" ? getUrl() : getUrl
      if (url.includes("cursor=cursor-page-2")) {
        olderCallCount += 1
        return olderCallCount === 1
          ? olderDeferred.promise
          : Promise.resolve(page2)
      }
      headCallCount += 1
      return headCallCount === 1 ? Promise.resolve(page1) : headRefetch.promise
    })

    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const loadPromise = get().fetchNextPageIfIdle()
    await waitFor(() => expect(olderCallCount).toBe(1))

    const inv = queryClient.invalidateQueries({
      queryKey: ["conversations", "user-1"],
    })
    await waitFor(() => expect(headCallCount).toBe(2))
    headRefetch.resolve(page1)
    await inv

    await expect(loadPromise).resolves.toBe(false)
    expect(get().hasUnrevealedPages()).toBe(false)
    expect(get().hasNextPage()).toBe(true)

    await expect(get().fetchNextPageIfIdle()).resolves.toBe(true)
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((m) => m.id)
      ).toEqual(["pair-new", "pair-old"])
    )
  })

  it("returns false when cancelQueries aborts an in-flight older-page fetch", async () => {
    const page1 = {
      items: [makePageItem("pair-new", "2026-12-09T10:29:45Z")],
      nextCursor: "cursor-page-2",
    }
    const olderDeferred = createDeferred<{
      items: ReturnType<typeof makePageItem>[]
      nextCursor: string
    }>()
    let olderCallCount = 0

    fetchMock.mockImplementation((getUrl: string | (() => string)) => {
      const url = typeof getUrl === "function" ? getUrl() : getUrl
      if (url.includes("cursor=cursor-page-2")) {
        olderCallCount += 1
        return olderDeferred.promise
      }
      return Promise.resolve(page1)
    })

    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const loadPromise = get().fetchNextPageIfIdle()
    await waitFor(() => expect(olderCallCount).toBe(1))

    await queryClient.cancelQueries({
      queryKey: ["conversations", "user-1"],
    })

    await expect(loadPromise).resolves.toBe(false)
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual(["pair-new"])
    expect(get().hasNextPage()).toBe(true)
  })

  it("propagates real older-page failures, rolls back visiblePageCount, and recovers on retry including stale cursor refresh", async () => {
    const page1Stale = {
      items: [makePageItem("pair-new", "2026-12-09T10:29:45Z")],
      nextCursor: "cursor-stale",
    }
    const page1Fresh = {
      items: [makePageItem("pair-new", "2026-12-09T10:29:45Z")],
      nextCursor: "cursor-fresh",
    }
    const page2 = {
      items: [makePageItem("pair-old", "2026-12-09T10:20:00Z")],
      nextCursor: "",
    }
    let headCallCount = 0
    let staleAttempts = 0

    fetchMock.mockImplementation((getUrl: string | (() => string)) => {
      const url = typeof getUrl === "function" ? getUrl() : getUrl
      if (url.includes("cursor=cursor-stale")) {
        staleAttempts += 1
        if (staleAttempts === 1) {
          return Promise.reject(
            new DittoHTTPError(503, "HTTP 503", {
              payload: {
                code: "conversation_feed_unavailable",
                status: 503,
              },
            })
          )
        }
        return Promise.reject(
          new DittoHTTPError(400, "HTTP 400", {
            payload: {
              code: "conversation_feed_invalid",
              status: 400,
              action: "fix_input",
              retryable: false,
            },
          })
        )
      }
      if (url.includes("cursor=cursor-fresh")) {
        return Promise.resolve(page2)
      }
      headCallCount += 1
      return Promise.resolve(headCallCount === 1 ? page1Stale : page1Fresh)
    })

    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    // 1. Transient 503 rejects to caller so UI can explain what failed and offer retry.
    await expect(get().fetchNextPageIfIdle()).rejects.toThrow("HTTP 503")
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual(["pair-new"])
    expect(get().hasUnrevealedPages()).toBe(false)
    expect(get().hasNextPage()).toBe(true)

    // 2. Stale cursor 400 rejects so caller knows to refresh head before retrying.
    await expect(get().fetchNextPageIfIdle()).rejects.toThrow("HTTP 400")
    expect(get().hasUnrevealedPages()).toBe(false)

    // 3. Refreshing the head replaces the stale cursor and retrying loads older messages.
    await get().refetch({ cancelRefetch: false, throwOnError: true })
    await expect(get().fetchNextPageIfIdle()).resolves.toBe(true)
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((m) => m.id)
      ).toEqual(["pair-new", "pair-old"])
    )
  })

  it("still propagates a genuine page-fetch error if cancelOlderPageFetch races after rejection", async () => {
    const page1 = {
      items: [makePageItem("pair-new", "2026-12-09T10:29:45Z")],
      nextCursor: "cursor-page-2",
    }
    const olderDeferred = createDeferred<typeof page1>()
    let olderCallCount = 0

    fetchMock.mockImplementation((getUrl: string | (() => string)) => {
      const url = typeof getUrl === "function" ? getUrl() : getUrl
      if (url.includes("cursor=cursor-page-2")) {
        olderCallCount += 1
        return olderDeferred.promise
      }
      return Promise.resolve(page1)
    })

    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const loadPromise = get().fetchNextPageIfIdle()
    await waitFor(() => expect(olderCallCount).toBe(1))

    // Simulate a race where cancelOlderPageFetch marks attempt.cancelled = true
    // too late for cancelQueries to abort the retryer, so the real 503 rejects.
    const cancelSpy = vi
      .spyOn(queryClient, "cancelQueries")
      .mockResolvedValueOnce(undefined)
    try {
      expect(get().cancelOlderPageFetch()).toBe(true)
      olderDeferred.reject(
        new DittoHTTPError(503, "HTTP 503", {
          payload: { code: "conversation_feed_unavailable", status: 503 },
        })
      )

      await expect(loadPromise).rejects.toThrow("HTTP 503")
    } finally {
      cancelSpy.mockRestore()
    }
    expect(get().hasUnrevealedPages()).toBe(false)
    expect(get().hasNextPage()).toBe(true)
  })
})

describe("composer_single_send_guard (first-send reply rendering)", () => {
  it("adopts a sending command row in place when stream.start beats command.ack so the reply renders on the first send without duplicates", async () => {
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const cmid = "cmid-first-send-1"
    const turnID = "turn-first-send-1"
    const input = [{ type: "text" as const, content: "Hello on first send" }]
    const sendingID = get().addSendingCommandMessage(input, "main", cmid)
    flush()
    expect(sendingID).toBe(`sending-${cmid}`)
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([`sending-${cmid}`])

    // stream.start arrives on the socket before command.ack resolves.
    const adopted = get().adoptSendingCommandMessage("main", "", cmid, turnID)
    expect(adopted).toBe(true)
    get().startRemoteStream(
      "main",
      "Hello on first send",
      "",
      { streamID: "stream-first-1", turnID },
      undefined,
      true
    )
    flush()
    get().appendRemoteStream("main", "First-send reply chunk", "", {
      streamID: "stream-first-1",
      turnID,
    })
    flush()

    // The single row is renamed in place and matches streamingAssistant so the
    // reply renders immediately without waiting for command.ack or a second send.
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([`remote-${turnID}`])
    expect(messageRenderKey(`remote-${turnID}`)).toBe(`sending-${cmid}`)
    expect(get().streamingAssistant()?.pendingMessageId).toBe(
      `remote-${turnID}`
    )
    expect(get().streamingAssistant()?.output).toEqual([
      { type: "text", content: "First-send reply chunk" },
    ])

    // When command.ack arrives later, addCommandMessage is idempotent and does
    // not create a duplicate message row.
    get().addCommandMessage(input, "main", turnID, {}, cmid)
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([`remote-${turnID}`])
  })

  it("keeps the sending graph pinned across a graph switch between stream.start adoption and delayed command.ack", async () => {
    const [activeGraph, setActiveGraph] = createSignal("")
    graphMocks.graph = activeGraph
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const cmid = "cmid-graph-switch-1"
    const turnID = "turn-graph-switch-1"
    const input = [{ type: "text" as const, content: "Send before switch" }]
    get().addSendingCommandMessage(input, "main", cmid)
    flush()

    // stream.start adopts the row in graph "".
    expect(get().adoptSendingCommandMessage("main", "", cmid, turnID)).toBe(
      true
    )
    flush()

    // User switches to another graph before the delayed command.ack arrives.
    setActiveGraph("graph-other")
    flush()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    // Delayed command.ack must target the original graph "" and not duplicate
    // the row into "graph-other".
    get().addCommandMessage(input, "main", turnID, {}, cmid)
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([])

    setActiveGraph("")
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([`remote-${turnID}`])
  })

  it("preserves an adopted sending row and its graph pin when send cleanup runs after stream.start adoption", async () => {
    const [activeGraph, setActiveGraph] = createSignal("")
    graphMocks.graph = activeGraph
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const cmid = "cmid-adopt-discard-1"
    const turnID = "turn-adopt-discard-1"
    const unacceptedCmid = "cmid-unaccepted-discard-1"
    get().addSendingCommandMessage(
      [{ type: "text", content: "Accepted via stream.start" }],
      "main",
      cmid
    )
    get().addSendingCommandMessage(
      [{ type: "text", content: "Never accepted" }],
      "main",
      unacceptedCmid
    )
    flush()
    expect(get().adoptSendingCommandMessage("main", "", cmid, turnID)).toBe(
      true
    )
    flush()

    // Switch graphs before send cleanup runs: cleanup must leave the adopted
    // turn and its graph pin intact while still discarding unaccepted rows.
    setActiveGraph("graph-other")
    flush()
    await waitFor(() => expect(get().isLoading()).toBe(false))
    get().discardSendingCommandMessage("main", "graph-other", cmid)
    get().discardSendingCommandMessage("main", "graph-other", unacceptedCmid)
    flush()

    // A later confirmation after the graph switch still targets the original
    // graph cleanly without creating a duplicate in graph-other.
    get().addCommandMessage(
      [{ type: "text", content: "Accepted via stream.start" }],
      "main",
      turnID,
      {},
      cmid
    )
    flush()
    expect(get().messages()).toEqual([])

    setActiveGraph("")
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([`remote-${turnID}`])
  })

  it("releases adopted-send bookkeeping when the adopted row is finalized without a command.ack", async () => {
    const [activeGraph, setActiveGraph] = createSignal("")
    graphMocks.graph = activeGraph
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const cmid = "cmid-adopt-finalize-1"
    const turnID = "turn-adopt-finalize-1"
    const input = [{ type: "text" as const, content: "Lost ack finalized" }]
    get().addSendingCommandMessage(input, "main", cmid)
    flush()
    expect(get().adoptSendingCommandMessage("main", "", cmid, turnID)).toBe(
      true
    )
    flush()

    // Stream finishes and finalizes the adopted row without command.ack ever
    // arriving. Both adopted bookkeeping and the graph pin must be released.
    get().startRemoteStream(
      "main",
      "Lost ack finalized",
      "",
      { streamID: "stream-finalize-1", turnID },
      undefined,
      true
    )
    flush()
    get().appendRemoteStream("main", "Final answer", "", {
      streamID: "stream-finalize-1",
      turnID,
    })
    flush()
    get().finishRemoteStream("main", "pair-final-1", "", {
      streamID: "stream-finalize-1",
      turnID,
    })
    flush()
    await waitFor(() =>
      expect(
        get()
          .messages()
          .map((m) => m.id)
      ).toEqual(["pair-final-1"])
    )

    // A late send-finally discard leaves the finalized row intact.
    get().discardSendingCommandMessage("main", "", cmid)
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual(["pair-final-1"])

    // Switching graphs and reusing cmid no longer routes to the released ""
    // graph pin, confirming sendingRowGraphs was cleaned up on finalization.
    setActiveGraph("graph-other")
    flush()
    await waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(
      [{ type: "text", content: "After release" }],
      "main",
      "turn-after-release",
      {},
      cmid
    )
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual(["remote-turn-after-release"])
  })

  it("keeps a resend's graph pin when an earlier adopted row for the reused clientMessageID finalizes later", async () => {
    const [activeGraph, setActiveGraph] = createSignal("")
    graphMocks.graph = activeGraph
    fetchMock.mockResolvedValue({ items: [], nextCursor: "" })
    const get = renderProvider()
    await waitFor(() => expect(get().isLoading()).toBe(false))

    const cmid = "cmid-reuse-pin-1"
    const firstTurn = "turn-reuse-first"
    const input = [{ type: "text" as const, content: "Reused send" }]
    get().addSendingCommandMessage(input, "main", cmid)
    flush()
    expect(get().adoptSendingCommandMessage("main", "", cmid, firstTurn)).toBe(
      true
    )
    flush()
    get().startRemoteStream(
      "main",
      "Reused send",
      "",
      { streamID: "stream-reuse-first", turnID: firstTurn },
      undefined,
      true
    )
    flush()

    // An unconfirmed resend reuses the same clientMessageID in graph "" while
    // the first adopted row has not finalized yet.
    get().addSendingCommandMessage(input, "main", cmid)
    flush()

    // The earlier adopted row finalizes now. It must not release the resend's
    // graph pin.
    get().finishRemoteStream("main", "pair-reuse-first", "", {
      streamID: "stream-reuse-first",
      turnID: firstTurn,
    })
    flush()

    // The user switches graphs before the resend's delayed command.ack. The
    // ack must still land on graph "", not the newly active graph.
    setActiveGraph("graph-other")
    flush()
    await waitFor(() => expect(get().isLoading()).toBe(false))
    get().addCommandMessage(input, "main", "turn-reuse-second", {}, cmid)
    flush()
    expect(
      get()
        .messages()
        .map((m) => m.id)
    ).toEqual([])
  })
})
