/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type Setter, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import { ThreadProvider, useThreads, useThreadSearch } from "./useThreads"

const authMocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  accountScopedStateVersion: () => 0 as number,
}))

const threadMocks = vi.hoisted(() => ({
  activeKgID: vi.fn<() => string | undefined>(() => ""),
  fetchWithDittoHeaders: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn<
    (
      urlFactory: unknown,
      schema?: unknown,
      options?: unknown
    ) => Promise<unknown>
  >(async () => ({
    items: [],
    nextCursor: "",
    agents: [],
    agentNextCursor: "",
    pinned: {
      items: [],
      nextCursor: "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    warnings: [],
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
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    data: { items: [] },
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

function sidebarListResponse(
  items: Session[] = [],
  nextCursor = "",
  options: {
    pinnedNextCursor?: string
    agentNextCursor?: string
    pinnedItems?: Session[]
  } = {}
) {
  return {
    items,
    nextCursor,
    agents: [],
    agentsTotal: 0,
    agentNextCursor: options.agentNextCursor ?? "",
    pinned: {
      items: options.pinnedItems ?? [],
      nextCursor: options.pinnedNextCursor ?? "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    warnings: [],
  }
}

function sidebarUnreadResponse(items: Session[] = [], nextCursor = "") {
  return {
    items,
    agents: [],
    agentsTotal: 0,
    nextCursor,
    total: items.length,
    unreadMessages: 0,
  }
}

function sidebarCountsResponse() {
  return {
    total: 0,
    pinnedTotal: 0,
    unreadTotal: 0,
    unreadMessages: 0,
    agentsTotal: 0,
    providers: [],
  }
}

const recentKey = (kgID = "", uid = "user-1") =>
  ["sessions", kgID, uid, "recent", ""] as const
const unreadKey = (kgID = "", uid = "user-1") =>
  ["sessions", kgID, uid, "unread", ""] as const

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
  threadMocks.fetchWithDittoHeaders.mockReset()
  threadMocks.fetchDittoAPIOrThrow.mockReset()
  threadMocks.fetchDittoAPIOrThrow.mockImplementation(
    async (urlFactory: unknown) => {
      const url =
        typeof urlFactory === "function"
          ? String(urlFactory())
          : String(urlFactory)
      if (url.includes("/counts")) return sidebarCountsResponse()
      if (url.includes("/unread")) return sidebarUnreadResponse()
      if (url.includes("/items/")) {
        const id = decodeURIComponent(url.split("/items/")[1].split("?")[0])
        const cached = queryClient.getQueryData<{
          pages: { items: Session[] }[]
        }>(recentKey())
        return {
          item:
            cached?.pages
              .flatMap((page) => page.items)
              .find((row) => row.id === id) ?? makeSession(id),
          agents: [],
        }
      }
      return sidebarListResponse()
    }
  )
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  queryClient.clear()
})

function markReadURL(): string | undefined {
  const call = threadMocks.fetchWithDittoHeaders.mock.calls.find(
    ([url, init]) =>
      typeof url === "function" &&
      (init as RequestInit | undefined)?.method === "POST"
  )
  return call ? (call[0] as (userID: string) => string)("user-1") : undefined
}

describe("ThreadProvider", () => {
  it.each([
    {
      order: "newer local, stale in-flight server",
      localToken: "new",
      firstServerToken: "stale",
      authoritativeToken: "new",
    },
    {
      order: "stale local, newer in-flight server",
      localToken: "stale-local",
      firstServerToken: "server-new",
      authoritativeToken: "server-new",
    },
  ])(
    "reconciles a mismatched selected frontier to the authoritative read ($order)",
    async ({ localToken, firstServerToken, authoritativeToken }) => {
      const threads = renderThreadProvider()
      await waitFor(() =>
        expect(
          queryClient.getQueryData([
            "sessions",
            "",
            "user-1",
            "selected",
            "main",
          ])
        ).toBeDefined()
      )
      let resolveFirst!: (value: unknown) => void
      let itemFetches = 0
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (factory: unknown) => {
          const url = String((factory as () => string)())
          if (!url.includes("/items/old-deep-link"))
            return sidebarListResponse()
          itemFetches += 1
          if (itemFetches === 1)
            return new Promise((resolve) => {
              resolveFirst = resolve
            })
          return {
            item: {
              ...makeSession("old-deep-link"),
              readToken: authoritativeToken,
              unread: false,
              unreadMessages: 0,
            },
            agents: [],
          }
        }
      )
      threads().setActiveThreadId("old-deep-link")
      await waitFor(() => expect(resolveFirst).toBeTypeOf("function"))
      threads().registerThreadMetadata({
        ...makeSession("old-deep-link"),
        readToken: localToken,
        unread: localToken === "stale-local",
        unreadMessages: localToken === "stale-local" ? 1 : 0,
      })
      resolveFirst({
        item: {
          ...makeSession("old-deep-link"),
          readToken: firstServerToken,
          unread: firstServerToken === "stale",
          unreadMessages: firstServerToken === "stale" ? 1 : 0,
        },
        agents: [],
      })
      await waitFor(() => expect(itemFetches).toBe(2))
      await waitFor(() =>
        expect(threads().selectedReadState()?.readToken).toBe(
          authoritativeToken
        )
      )
      expect(threads().selectedReadState()?.unread).toBe(false)
      // Converged: the reconcile refetch matched and did not schedule another.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(itemFetches).toBe(2)
      expect(threads().selectedReadState()?.readToken).toBe(authoritativeToken)
    }
  )

  it.each([false, true])(
    "ignores a cancelled same-token selected response after mark-read succeeds (cached=%s)",
    async (cached) => {
      const unreadRow = {
        ...makeSession("thread-1"),
        readToken: "t0",
        unread: true,
        unreadMessages: 1,
      }
      queryClient.setQueryData(recentKey(), {
        pages: [sidebarListResponse([unreadRow])],
        pageParams: [""],
      })
      const threads = renderThreadProvider()
      if (cached) {
        threads().setActiveThreadId("thread-1")
        await waitFor(() =>
          expect(
            queryClient.getQueryData([
              "sessions",
              "",
              "user-1",
              "selected",
              "thread-1",
            ])
          ).toBeDefined()
        )
      }

      // Fetch A: deferred, and the transport ignores abort so it still resolves.
      // Fetch B: the post-ack authoritative read.
      let resolveStale!: (value: unknown) => void
      let staleSignal: AbortSignal | undefined
      let itemFetches = 0
      threadMocks.fetchDittoAPIOrThrow.mockImplementation(
        async (factory: unknown, _schema?: unknown, options?: unknown) => {
          const url = String((factory as () => string)())
          if (url.includes("/counts")) return sidebarCountsResponse()
          if (url.includes("/unread")) return sidebarUnreadResponse()
          if (!url.includes("/items/thread-1")) return sidebarListResponse()
          itemFetches += 1
          if (itemFetches === 1) {
            staleSignal = (options as { signal?: AbortSignal } | undefined)
              ?.signal
            return new Promise((resolve) => {
              resolveStale = resolve
            })
          }
          return {
            item: { ...unreadRow, unread: false, unreadMessages: 0 },
            agents: [],
          }
        }
      )
      if (!cached) threads().setActiveThreadId("thread-1")
      else
        void queryClient.refetchQueries({
          queryKey: ["sessions", "", "user-1", "selected", "thread-1"],
          exact: true,
        })
      await waitFor(() => expect(resolveStale).toBeTypeOf("function"))

      threadMocks.fetchWithDittoHeaders.mockResolvedValue({
        ok: true,
        json: async () => ({
          id: "thread-1",
          provider: "",
          marked: true,
          readAt: "2026-09-13T20:00:00.000Z",
          unreadMessages: 0,
        }),
      })
      await threads().acknowledgeSelectedThreadRead("thread-1", "t0")

      await waitFor(() => expect(itemFetches).toBe(2))
      expect(staleSignal?.aborted).toBe(true)
      await waitFor(() =>
        expect(
          queryClient.getQueryState([
            "sessions",
            "",
            "user-1",
            "selected",
            "thread-1",
          ])?.fetchStatus
        ).toBe("idle")
      )
      expect(threads().selectedReadState()?.unread).toBe(false)

      // The cancelled request now resolves with the pre-ack, same-token row.
      resolveStale({ item: unreadRow, agents: [] })
      await new Promise((resolve) => setTimeout(resolve, 20))

      const row = threads()
        .sessions()
        .find((candidate) => candidate.id === "thread-1")
      expect(row?.readToken).toBe("t0")
      expect(row?.unread).toBe(false)
      expect(row?.unreadMessages).toBe(0)
      expect(threads().selectedReadState()).toMatchObject({
        readToken: "t0",
        unread: false,
        unreadMessages: 0,
      })
      expect(
        queryClient
          .getQueryData<{ pages: { items: Session[] }[] }>(recentKey())
          ?.pages[0].items.find((candidate) => candidate.id === "thread-1")
          ?.unread
      ).toBe(false)
      expect(itemFetches).toBe(2)
    }
  )

  it("projects Main metadata even when no Main row is in recent or pinned", async () => {
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (factory: unknown) => {
        const url = String((factory as () => string)())
        if (url.includes("/items/main"))
          return {
            item: {
              ...makeSession("main"),
              readToken: "main-fresh",
              unread: true,
              unreadMessages: 1,
            },
            agents: [],
          }
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        return sidebarListResponse()
      }
    )
    const threads = renderThreadProvider()
    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "main",
        readToken: "main-fresh",
        unread: true,
        unreadMessages: 1,
      })
    )
    expect(
      queryClient.getQueryData<{ pages: { items: Session[] }[] }>(recentKey())
        ?.pages[0].items
    ).toEqual([])
    expect(
      threads()
        .sessions()
        .some((row) => row.id === "main")
    ).toBe(false)
  })

  it("refreshes the selected cached read frontier without fetching other rows or bodies", async () => {
    const row = {
      ...makeSession("thread-1"),
      readToken: "old",
      unread: false,
      unreadMessages: 0,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([row])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    await waitFor(() =>
      expect(
        queryClient.getQueryData([
          "sessions",
          "",
          "user-1",
          "selected",
          "thread-1",
        ])
      ).toBeDefined()
    )
    const urls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (factory: unknown) => {
        const url = String((factory as () => string)())
        urls.push(url)
        return {
          item: { ...row, readToken: "fresh", unread: true, unreadMessages: 1 },
          agents: [],
        }
      }
    )
    await queryClient.invalidateQueries({
      queryKey: ["sessions", "", "user-1", "selected", "thread-1"],
      exact: true,
    })
    await waitFor(() =>
      expect(threads().selectedReadState()?.readToken).toBe("fresh")
    )
    expect(urls).toEqual(["/api/v3/users/user-1/chat-sidebar/items/thread-1"])
  })

  it.each(["archive", "delete"])(
    "drops a registered old search row after %s",
    async (action) => {
      const threads = renderThreadProvider()
      threads().registerThreadMetadata(makeSession("old-search"))
      expect(
        threads()
          .sessions()
          .some((row) => row.id === "old-search")
      ).toBe(true)
      threadMocks.fetchWithDittoHeaders.mockResolvedValue({ ok: true })
      if (action === "archive")
        await threads().updateThread("old-search", { status: "archived" })
      else await threads().deleteThread("old-search")
      await waitFor(() =>
        expect(
          threads()
            .sessions()
            .some((row) => row.id === "old-search")
        ).toBe(false)
      )
    }
  )

  it("keeps registered rows when deletion fails", async () => {
    const threads = renderThreadProvider()
    threads().registerThreadMetadata(makeSession("old-search"))
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({ ok: false })
    await expect(threads().deleteThread("old-search")).rejects.toThrow(
      "Failed to delete thread"
    )
    expect(
      threads()
        .sessions()
        .some((row) => row.id === "old-search")
    ).toBe(true)
  })

  it("projects session titles from the scoped query cache", async () => {
    const first = makeSession("thread-1")
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([first])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()

    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Work"))

    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([{ ...first, title: "Growth" }])],
      pageParams: [""],
    })
    await waitFor(() => expect(threads().sessions()[0]?.title).toBe("Growth"))
  })

  it("does not suspend a parent when the successful sessions query resets", async () => {
    const session = makeSession("thread-1")
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([session])],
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
    void queryClient.resetQueries({ queryKey: recentKey() })

    await waitFor(() => {
      expect(screen.queryByText("Suspended")).toBeNull()
      expect(screen.getByText("No session")).toBeInTheDocument()
    })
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

  it("keeps pagination explicit instead of auto-draining old metadata pages", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        if (url.includes("/counts")) return sidebarCountsResponse()
        if (url.includes("/unread")) return sidebarUnreadResponse()
        if (url.includes("/items/"))
          return { item: makeSession("main"), agents: [] }
        return sidebarListResponse(
          [],
          url.includes("cursor=next") ? "" : "next"
        )
      }
    )
    const threads = renderThreadProvider()

    await waitFor(() =>
      expect(seenUrls.some((url) => url.includes("/chat-sidebar?"))).toBe(true)
    )
    await Promise.resolve()

    expect(seenUrls.some((url) => url.includes("cursor=next"))).toBe(false)

    await waitFor(() => expect(threads().hasNextPage()).toBe(true))
    await threads().fetchNextPage()

    expect(seenUrls.some((url) => url.includes("cursor=next"))).toBe(true)
  })

  it("registers server search metadata so an unloaded selection is visible locally", async () => {
    const old = makeSession("old-thread")
    const threads = renderThreadProvider()

    expect(
      threads()
        .sessions()
        .some((session) => session.id === old.id)
    ).toBe(false)

    threads().registerThreadMetadata(old)

    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .some((session) => session.id === old.id)
      ).toBe(true)
    )
  })

  it("keeps an old selected search row available outside loaded sidebar pages", async () => {
    const old = {
      ...makeSession("old-aaliyah"),
      title: "Aaliyah Ledger Old Telegram",
      type: "external" as const,
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([makeSession("visible-thread")])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()

    threads().registerThreadMetadata(old)
    threads().setActiveThreadId(old.id)

    await waitFor(() => {
      expect(threads().activeThreadId()).toBe(old.id)
      expect(
        threads()
          .sessions()
          .some((session) => session.title === "Aaliyah Ledger Old Telegram")
      ).toBe(true)
    })
  })

  it("posts the selected read token exactly after selected content is acknowledged", async () => {
    const unread = {
      ...makeSession("thread-1"),
      metadata: { provider: "slack" },
      unread: true,
      unreadMessages: 2,
      readToken: "read-token-1",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "slack",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")

    await threads().acknowledgeSelectedThreadRead("thread-1")

    // A URL builder, so fetchWithDittoHeaders prefixes the API origin.
    expect(markReadURL()).toBe(
      "/api/v3/users/user-1/chat-sidebar/items/thread-1/read?provider=slack"
    )
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ readToken: "read-token-1" }),
      })
    )
    const firstReadCall = threadMocks.fetchWithDittoHeaders.mock.calls[0]
    if (!firstReadCall) throw new Error("Missing mark-read request")
    expect((firstReadCall[1] as RequestInit).body).not.toContain("readAt")
    await waitFor(() => {
      const session = threads()
        .sessions()
        .find((candidate) => candidate.id === "thread-1")
      expect(session?.unread).toBe(false)
      expect(session?.unreadMessages).toBe(0)
    })
  })

  it("does not acknowledge a token seen only in the background unread lane", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "unread-only-token",
    }
    queryClient.setQueryData(unreadKey(), {
      pages: [sidebarUnreadResponse([unread])],
      pageParams: [""],
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")

    await threads().acknowledgeSelectedThreadRead("thread-1")

    expect(threadMocks.fetchWithDittoHeaders).not.toHaveBeenCalled()
  })

  it("acknowledges Main when the visible selected session is implicit", async () => {
    const main = {
      ...makeSession("main"),
      title: "Main Agent",
      unread: true,
      unreadMessages: 1,
      readToken: "main-read-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([main])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "main",
        provider: "ditto",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    const threads = renderThreadProvider()

    await threads().acknowledgeSelectedThreadRead("main")

    // A URL builder, so fetchWithDittoHeaders prefixes the API origin.
    expect(markReadURL()).toBe(
      "/api/v3/users/user-1/chat-sidebar/items/main/read"
    )
    expect(threadMocks.fetchWithDittoHeaders).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ readToken: "main-read-token" }),
      })
    )
    await waitFor(() =>
      expect(threads().selectedReadState()?.unread).toBe(false)
    )
  })

  it("updates selected read state when metadata arrives after the body", async () => {
    const threads = renderThreadProvider()
    threads().setActiveThreadId("late-thread")

    expect(threads().selectedReadState()).toBeNull()

    threads().registerThreadMetadata({
      ...makeSession("late-thread"),
      unread: true,
      unreadMessages: 1,
      readToken: "late-read-token",
    })

    await waitFor(() =>
      expect(threads().selectedReadState()).toEqual({
        sessionId: "late-thread",
        readToken: "late-read-token",
        unread: true,
        unreadMessages: 1,
      })
    )
  })

  it("preserves unread when newer activity changes the selected read token before mark completes", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "old-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    const mark = threads().acknowledgeSelectedThreadRead("thread-1")

    queryClient.setQueryData(recentKey(), {
      pages: [
        sidebarListResponse([
          { ...unread, unreadMessages: 2, readToken: "new-token" },
        ]),
      ],
      pageParams: [""],
    })
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((candidate) => candidate.id === "thread-1")?.readToken
      ).toBe("new-token")
    )
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    await mark

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    expect(session?.unread).toBe(true)
    expect(session?.unreadMessages).toBe(2)
    expect(session?.readToken).toBe("new-token")
  })

  it("applies the authoritative mark-read item instead of blindly clearing unread", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "old-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "ditto",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
        unreadMessages: 4,
        item: {
          id: "thread-1",
          kgID: "",
          type: "chat",
          title: "Work",
          status: "active",
          pinned: false,
          metadata: null,
          createdAt: "2026-07-03T00:00:00.000Z",
          updatedAt: "2026-07-03T00:01:00.000Z",
          unread: true,
          unreadMessages: 4,
          readToken: "new-server-token",
        },
      }),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")

    await threads().acknowledgeSelectedThreadRead("thread-1")

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    expect(session?.unread).toBe(true)
    expect(session?.unreadMessages).toBe(4)
    expect(session?.readToken).toBe("new-server-token")
  })

  it("does not apply a stale authoritative item after cached token advances", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "old-token",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    const mark = threads().acknowledgeSelectedThreadRead(
      "thread-1",
      "old-token"
    )

    queryClient.setQueryData(recentKey(), {
      pages: [
        sidebarListResponse([
          { ...unread, unreadMessages: 3, readToken: "new-token" },
        ]),
      ],
      pageParams: [""],
    })
    await waitFor(() =>
      expect(
        threads()
          .sessions()
          .find((candidate) => candidate.id === "thread-1")?.readToken
      ).toBe("new-token")
    )
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "ditto",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
        item: {
          id: "thread-1",
          kgID: "",
          type: "chat",
          title: "Stale server item",
          status: "active",
          pinned: false,
          metadata: null,
          createdAt: "2026-07-03T00:00:00.000Z",
          updatedAt: "2026-07-03T00:01:00.000Z",
          unread: false,
          unreadMessages: 0,
          readToken: "old-token",
        },
      }),
    })
    await mark

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    expect(session?.title).toBe("Work")
    expect(session?.unread).toBe(true)
    expect(session?.unreadMessages).toBe(3)
    expect(session?.readToken).toBe("new-token")
  })

  it("leaves unread intact when selected mark-read fails", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "read-token-1",
    }
    queryClient.setQueryData(recentKey(), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    threadMocks.fetchWithDittoHeaders.mockResolvedValue({
      ok: false,
      json: async () => ({}),
    })
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")

    await expect(
      threads().acknowledgeSelectedThreadRead("thread-1")
    ).rejects.toThrow("Failed to mark thread read")

    const session = threads()
      .sessions()
      .find((candidate) => candidate.id === "thread-1")
    expect(session?.unread).toBe(true)
    expect(session?.unreadMessages).toBe(1)
  })

  it("does not let an old graph mark-read response update the current scope cache", async () => {
    const unread = {
      ...makeSession("thread-1"),
      unread: true,
      unreadMessages: 1,
      readToken: "read-token-1",
    }
    threadMocks.activeKgID.mockReturnValue("org-a")
    queryClient.setQueryData(recentKey("org-a"), {
      pages: [sidebarListResponse([unread])],
      pageParams: [""],
    })
    let resolveResponse!: (value: unknown) => void
    threadMocks.fetchWithDittoHeaders.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve
      })
    )
    const threads = renderThreadProvider()
    threads().setActiveThreadId("thread-1")
    const mark = threads().acknowledgeSelectedThreadRead("thread-1")

    threadMocks.activeKgID.mockReturnValue("org-b")
    queryClient.setQueryData(recentKey("org-b"), {
      pages: [sidebarListResponse([{ ...unread, readToken: "org-b-token" }])],
      pageParams: [""],
    })
    resolveResponse({
      ok: true,
      json: async () => ({
        id: "thread-1",
        provider: "",
        marked: true,
        readAt: "2026-09-13T20:00:00.000Z",
      }),
    })
    await mark

    const current = queryClient.getQueryData<{
      pages: ReturnType<typeof sidebarListResponse>[]
    }>(recentKey("org-b"))
    expect(current?.pages[0]?.items[0]?.unread).toBe(true)
    expect(current?.pages[0]?.items[0]?.readToken).toBe("org-b-token")
  })

  it("debounces search and does not restart exhausted search lanes", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        if (url.includes("pinnedCursor=pinned-final")) {
          return sidebarListResponse([], "", {
            pinnedNextCursor: "",
            agentNextCursor: "",
          })
        }
        if (url.includes("cursor=recent-next")) {
          return sidebarListResponse([], "", {
            pinnedNextCursor: "pinned-final",
            agentNextCursor: "",
          })
        }
        return sidebarListResponse([], "recent-next", {
          pinnedNextCursor: "pinned-next",
          agentNextCursor: "agent-next",
        })
      }
    )
    const [query, setQuery] = createSignal("")
    let search!: ReturnType<typeof useThreadSearch>
    const Harness = () => {
      search = useThreadSearch(query)
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    setQuery("Aaliyah")
    expect(seenUrls).toHaveLength(0)
    await new Promise((resolve) => setTimeout(resolve, 280))

    await waitFor(() => expect(search.hasNextPage()).toBe(true))
    await search.fetchNextPage()
    await waitFor(() => expect(search.hasNextPage()).toBe(true))
    await search.fetchNextPage()

    expect(
      seenUrls.some(
        (url) =>
          url.includes("cursor=recent-next") &&
          url.includes("pinnedCursor=pinned-next") &&
          url.includes("agentCursor=agent-next")
      )
    ).toBe(true)
    expect(
      seenUrls.some(
        (url) =>
          url.includes("pinnedCursor=pinned-final") &&
          !url.includes("cursor=recent-next") &&
          !url.includes("agentCursor=agent-next")
      )
    ).toBe(true)
  })

  it("still pages standalone agent search results when thread lanes are exhausted", async () => {
    const seenUrls: string[] = []
    threadMocks.fetchDittoAPIOrThrow.mockImplementation(
      async (urlFactory: unknown) => {
        const url =
          typeof urlFactory === "function"
            ? String(urlFactory())
            : String(urlFactory)
        seenUrls.push(url)
        return sidebarListResponse([], "", {
          agentNextCursor: url.includes("agentCursor=agent-next")
            ? ""
            : "agent-next",
        })
      }
    )
    const [query, setQuery] = createSignal("")
    let search!: ReturnType<typeof useThreadSearch>
    const Harness = () => {
      search = useThreadSearch(query)
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    setQuery("agent")
    await new Promise((resolve) => setTimeout(resolve, 280))

    await waitFor(() => expect(search.hasNextPage()).toBe(true))
    await search.fetchNextPage()
    await waitFor(() => expect(search.hasNextPage()).toBe(false))

    expect(
      seenUrls.some(
        (url) =>
          url.includes("agentCursor=agent-next") &&
          new URL(url, "https://test.invalid").searchParams.get("limit") ===
            "1" &&
          new URL(url, "https://test.invalid").searchParams.get(
            "pinnedLimit"
          ) === "1" &&
          !url.includes("cursor=") &&
          !url.includes("pinnedCursor=")
      )
    ).toBe(true)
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
})
