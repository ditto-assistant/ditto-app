/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type Setter, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
  publishChatSocketCapabilities,
  publishChatSocketConnected,
} from "@/api/chatSocket"
import type { Session } from "@/api/sessions"
import { loadThreadReadState } from "@/lib/threadReadState"
import {
  CONNECTOR_SESSIONS_RECOVERY_POLL_MS,
  connectorSessionsRecoveryInterval,
  ThreadProvider,
  useThreads,
} from "./useThreads"

const authMocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  accountScopedStateVersion: () => 0 as number,
}))

const threadMocks = vi.hoisted(() => ({
  activeKgID: vi.fn<() => string | undefined>(() => ""),
  connectorReadStates: [] as Array<{
    sessionId: string
    provider: string
    unreadCount: number
  }>,
  fetchWithDittoHeaders: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(async () => ({
    items: [] as unknown[],
    nextCursor: "",
  })),
  fetchDittoAPI: vi.fn(async () => ({
    ok: {
      sessionId: "",
      provider: "",
      unreadCount: 0,
      nativeSupported: false,
      providerSynced: false,
    },
  })),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: authMocks.user,
    accountScopedStateVersion: authMocks.accountScopedStateVersion,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => threadMocks.activeKgID,
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    threadMocks.fetchWithDittoHeaders(...args),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: threadMocks.fetchDittoAPIOrThrow,
  fetchDittoAPI: threadMocks.fetchDittoAPI,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get data() {
      return { threads: threadMocks.connectorReadStates }
    },
    isSuccess: true,
    isPending: false,
    isLoading: false,
    isFetching: false,
  }),
}))

type ThreadsContext = ReturnType<typeof useThreads>

let queryClient: QueryClient
let setAccountScopedStateVersion: Setter<number>

function makeSession(id: string): Session {
  return {
    id,
    type: "chat",
    title: "Work",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-07-03T00:00:00.000Z",
    updatedAt: "2026-07-03T00:00:00.000Z",
  }
}

function renderThreadProvider() {
  let threads!: ThreadsContext

  const Harness = () => {
    threads = useThreads()
    return null
  }

  render(() => (
    <QueryClientProvider client={queryClient}>
      <ThreadProvider>
        <Harness />
      </ThreadProvider>
    </QueryClientProvider>
  ))

  return () => threads
}

beforeEach(() => {
  localStorage.clear()
  publishChatSocketCapabilities([])
  publishChatSocketConnected(false)
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const [version, setVersion] = createSignal(0)
  authMocks.accountScopedStateVersion = version
  setAccountScopedStateVersion = setVersion
  threadMocks.activeKgID.mockReset()
  threadMocks.activeKgID.mockReturnValue("")
  threadMocks.connectorReadStates = []
  threadMocks.fetchWithDittoHeaders.mockReset()
  threadMocks.fetchDittoAPIOrThrow.mockClear()
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("ThreadProvider", () => {
  it("polls sessions unless a connected socket negotiated connector events", async () => {
    expect(connectorSessionsRecoveryInterval(false, false)).toBe(
      CONNECTOR_SESSIONS_RECOVERY_POLL_MS
    )
    expect(connectorSessionsRecoveryInterval(true, false)).toBe(
      CONNECTOR_SESSIONS_RECOVERY_POLL_MS
    )
    expect(connectorSessionsRecoveryInterval(true, true)).toBe(false)

    renderThreadProvider()
    const refetchInterval = () =>
      (
        queryClient.getQueryCache().find({
          queryKey: ["sessions", "", "user-1"],
        })?.options as { refetchInterval?: number | false } | undefined
      )?.refetchInterval

    await waitFor(() =>
      expect(refetchInterval()).toBe(CONNECTOR_SESSIONS_RECOVERY_POLL_MS)
    )
    publishChatSocketConnected(true)
    await waitFor(() =>
      expect(refetchInterval()).toBe(CONNECTOR_SESSIONS_RECOVERY_POLL_MS)
    )
    publishChatSocketCapabilities([CONNECTOR_MESSAGE_EVENTS_CAPABILITY])
    await waitFor(() => expect(refetchInterval()).toBe(false))
    publishChatSocketConnected(false)
    await waitFor(() =>
      expect(refetchInterval()).toBe(CONNECTOR_SESSIONS_RECOVERY_POLL_MS)
    )
  })

  it("projects session titles when cache updates share a timestamp", async () => {
    const first = makeSession("thread-1")
    const updatedAt = Date.now()
    queryClient.setQueryData(
      ["sessions", "", "user-1"],
      {
        pages: [{ items: [first], nextCursor: "" }],
        pageParams: [""],
      },
      { updatedAt }
    )
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Work"))

    queryClient.setQueryData(
      ["sessions", "", "user-1"],
      {
        pages: [{ items: [{ ...first, title: "Growth" }], nextCursor: "" }],
        pageParams: [""],
      },
      { updatedAt }
    )
    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Growth"))
  })

  it("does not suspend a parent when the successful sessions query resets", async () => {
    const session = makeSession("thread-1")
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [session], nextCursor: "" }],
      pageParams: [""],
    })
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      () => new Promise(() => {})
    )
    const Harness = () => {
      const threads = useThreads()
      return <p>{threads.sessions()[0]?.title ?? "No session"}</p>
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<p>Suspended</p>}>
          <ThreadProvider>
            <Harness />
          </ThreadProvider>
        </Suspense>
      </QueryClientProvider>
    ))

    expect(screen.getByText("Work")).toBeInTheDocument()
    void queryClient.resetQueries({ queryKey: ["sessions", "", "user-1"] })

    await waitFor(() => {
      expect(screen.queryByText("Suspended")).toBeNull()
      expect(screen.getByText("Work")).toBeInTheDocument()
    })
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [], nextCursor: "" }],
      pageParams: [""],
    })
    await waitFor(() =>
      expect(screen.getByText("No session")).toBeInTheDocument()
    )
  })

  it("drops retained reset rows when the graph or account scope changes", async () => {
    const [graph, setGraph] = createSignal<string | undefined>("")
    threadMocks.activeKgID.mockImplementation(graph)
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      () => new Promise(() => {})
    )
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [makeSession("thread-1")], nextCursor: "" }],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    expect(threads().sessions()).toHaveLength(1)
    void queryClient.resetQueries({ queryKey: ["sessions", "", "user-1"] })
    await waitFor(() => expect(threads().sessions()).toHaveLength(1))
    setAccountScopedStateVersion(1)
    await waitFor(() => expect(threads().sessions()).toHaveLength(0))
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [makeSession("thread-1")], nextCursor: "" }],
      pageParams: [""],
    })
    await waitFor(() => expect(threads().sessions()).toHaveLength(1))
    setGraph("another-graph")
    await waitFor(() => expect(threads().sessions()).toHaveLength(0))
  })

  it("clears selected and edited thread state when account-scoped state resets", async () => {
    const threads = renderThreadProvider()

    threads().setActiveThreadId("thread-1")
    threads().setEditingSession(makeSession("thread-1"))

    expect(threads().activeThreadId()).toBe("thread-1")
    expect(threads().editingSession()?.id).toBe("thread-1")

    setAccountScopedStateVersion(1)

    await waitFor(() => {
      expect(threads().activeThreadId()).toBeNull()
      expect(threads().editingSession()).toBeNull()
    })
  })

  it("scopes agent mutations to the active company graph", async () => {
    const graphKgID = "app_omniaura-b6ea13_owner-1"
    threadMocks.activeKgID.mockReturnValue(graphKgID)
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => makeSession("thread-1"),
    })
    const threads = renderThreadProvider()

    await threads().createThread({ title: "Marketing" })
    await threads().updateThread("thread-1", { title: "Growth" })
    await threads().deleteThread("thread-1")

    const expectedBase = "/api/v3/users/user-1/sessions"
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(`${expectedBase}?kg=${graphKgID}`),
      expect.objectContaining({ method: "POST" })
    )
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`${expectedBase}/thread-1?kg=${graphKgID}`),
      expect.objectContaining({ method: "PATCH" })
    )
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining(`${expectedBase}/thread-1?kg=${graphKgID}`),
      expect.objectContaining({ method: "DELETE" })
    )
  })

  it("creates Search sessions with metadata and an idempotency key atomically", async () => {
    const created = {
      ...makeSession("search-card-1"),
      title: "Search",
      metadata: {
        searchCard: { version: 1 as const, state: "active" as const },
      },
    }
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => created,
    })
    const threads = renderThreadProvider()

    await expect(
      threads().createThread({
        title: "Search",
        metadata: created.metadata,
        clientRequestID: "search-request-1",
      })
    ).resolves.toMatchObject(created)

    const [, init] = threadMocks.fetchWithDittoHeaders.mock.calls[0] as [
      string,
      RequestInit,
    ]
    expect(JSON.parse(String(init.body))).toEqual({
      title: "Search",
      thoughtTrainItems: [],
      metadata: created.metadata,
      clientRequestID: "search-request-1",
      allowedTools: [],
    })
  })

  it("performs no Personal Main reads or writes for an unresolved alias", async () => {
    threadMocks.activeKgID.mockReturnValue(undefined)
    const threads = renderThreadProvider()

    await Promise.resolve()
    expect(threadMocks.fetchDittoAPIOrThrow).not.toHaveBeenCalled()
    await expect(
      threads().createThread({ title: "Must not leak" })
    ).rejects.toThrow("Workspace scope is not resolved")
    expect(threadMocks.fetchWithDittoHeaders).not.toHaveBeenCalled()
  })

  it("baselines existing threads, surfaces later activity, and clears it on read", async () => {
    const initial = makeSession("thread-1")
    threadMocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      items: [initial],
      nextCursor: "",
    })
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()).toHaveLength(1))
    expect(threads().isThreadUnread(initial)).toBe(false)

    const updated = {
      ...initial,
      updatedAt: "2026-07-03T00:05:00.000Z",
    }
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: [updated], nextCursor: "" }],
      pageParams: [""],
    })

    await waitFor(() => {
      expect(threads().isThreadUnread(updated)).toBe(true)
      expect(threads().unreadCount()).toBe(1)
    })

    threads().markThreadRead(updated.id, updated.updatedAt)
    expect(threads().isThreadUnread(updated)).toBe(false)
    expect(loadThreadReadState("user-1", "")?.readThrough[updated.id]).toBe(
      updated.updatedAt
    )

    threads().touchSession(updated.id)
    expect(threads().isThreadUnread(threads().sessions()[0])).toBe(false)
  })

  it("repairs bulk-maintenance timestamps but keeps one-off activity unread", async () => {
    const initial = [
      makeSession("gaming"),
      makeSession("cooking"),
      makeSession("legal"),
      makeSession("research"),
    ]
    threadMocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      items: initial,
      nextCursor: "",
    })
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()).toHaveLength(4))

    const maintenanceAt = "2026-09-05T03:17:23.303055+02:00"
    const refreshed = initial.map((item, index) => ({
      ...item,
      updatedAt: index < 3 ? maintenanceAt : "2026-09-05T04:09:02.387034+02:00",
    }))
    queryClient.setQueryData(["sessions", "", "user-1"], {
      pages: [{ items: refreshed, nextCursor: "" }],
      pageParams: [""],
    })

    await waitFor(() => {
      expect(threads().isThreadUnread(refreshed[0])).toBe(false)
      expect(threads().isThreadUnread(refreshed[1])).toBe(false)
      expect(threads().isThreadUnread(refreshed[2])).toBe(false)
      expect(threads().isThreadUnread(refreshed[3])).toBe(true)
      expect(threads().unreadCount()).toBe(1)
    })
    expect(loadThreadReadState("user-1", "")?.readThrough.gaming).toBe(
      maintenanceAt
    )
  })

  it("uses server message receipts for connector threads and writes read state", async () => {
    const connector: Session = {
      ...makeSession("external:slack:C123"),
      type: "external",
      metadata: { provider: "slack" },
    }
    threadMocks.connectorReadStates = [
      { sessionId: connector.id, provider: "slack", unreadCount: 3 },
    ]
    threadMocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      items: [connector],
      nextCursor: "",
    })
    threadMocks.fetchDittoAPI.mockImplementationOnce(async () => {
      threadMocks.connectorReadStates[0].unreadCount = 0
      return {
        ok: {
          sessionId: connector.id,
          provider: "slack",
          unreadCount: 0,
          nativeSupported: true,
          providerSynced: true,
        },
      }
    })
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()).toHaveLength(1))
    expect(threads().isThreadUnread(connector)).toBe(true)

    threads().markThreadRead(connector.id, connector.updatedAt)
    expect(threads().isThreadUnread(connector)).toBe(false)
    await waitFor(() => expect(threadMocks.fetchDittoAPI).toHaveBeenCalled())
  })
})
