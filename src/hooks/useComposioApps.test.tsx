import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  COMPOSIO_APPS_QUERY_KEY,
  useComposioApps,
  type UseComposioAppsOptions,
  useConnectComposioApp,
  useDisconnectComposioApp,
  useUpdateComposioConnectionAlias,
} from "./useComposioApps"

const mocks = vi.hoisted(() => ({
  listComposioApps: vi.fn(),
  connectComposioApp: vi.fn(),
  reconnectComposioConnection: vi.fn(),
  disconnectComposioApp: vi.fn(),
  updateComposioConnectionAlias: vi.fn(),
  uid: "user-1",
  trackCompletion: vi.fn(),
}))

vi.mock("./useComposioConnectionCompletion", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("./useComposioConnectionCompletion")
  >()),
  useComposioConnectionCompletion: () => mocks.trackCompletion,
}))

vi.mock("@/api/composio", () => ({
  listComposioApps: mocks.listComposioApps,
  connectComposioApp: mocks.connectComposioApp,
  reconnectComposioConnection: mocks.reconnectComposioConnection,
  disconnectComposioApp: mocks.disconnectComposioApp,
  updateComposioConnectionAlias: mocks.updateComposioConnectionAlias,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

const firstPage = {
  apps: [],
  nextCursor: "cursor-2",
  total: 1432,
  categories: ["calendar", "productivity"],
}

const secondPage = {
  apps: [],
  total: 1432,
  categories: ["calendar", "productivity"],
}

describe("useComposioApps", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    mocks.uid = "user-1"
    mocks.trackCompletion.mockReset()
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.listComposioApps.mockReset()
    mocks.connectComposioApp.mockReset()
    mocks.reconnectComposioConnection.mockReset()
    mocks.disconnectComposioApp.mockReset()
    mocks.updateComposioConnectionAlias.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderWithClient<T>(useValue: () => T) {
    let value!: T
    const Harness = () => {
      value = useValue()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => value
  }

  it("loads cursor pages with reactive server-side filters", async () => {
    mocks.listComposioApps.mockImplementation(
      async (_uid: string, params: { cursor?: string }) =>
        params.cursor ? { ok: secondPage } : { ok: firstPage }
    )
    const [filters, setFilters] = createSignal<UseComposioAppsOptions>({
      query: "calendar",
      status: "available",
      category: "productivity",
      limit: 25,
    })

    const catalog = renderWithClient(() => useComposioApps(filters))

    await waitFor(() => expect(catalog().hasNextPage).toBe(true))
    expect(mocks.listComposioApps).toHaveBeenNthCalledWith(1, "user-1", {
      query: "calendar",
      status: "available",
      category: "productivity",
      cursor: undefined,
      limit: 25,
    })
    expect(catalog().hasNextPage).toBe(true)

    await catalog().fetchNextPage()
    expect(mocks.listComposioApps).toHaveBeenNthCalledWith(2, "user-1", {
      query: "calendar",
      status: "available",
      category: "productivity",
      cursor: "cursor-2",
      limit: 25,
    })

    setFilters({ query: "gmail", limit: 10 })
    flush()
    await waitFor(() => expect(mocks.listComposioApps).toHaveBeenCalledTimes(3))
    expect(mocks.listComposioApps).toHaveBeenNthCalledWith(3, "user-1", {
      query: "gmail",
      status: undefined,
      category: "",
      cursor: undefined,
      limit: 10,
    })
  })

  it("returns API errors from the catalog query", async () => {
    const failure = new Error("catalog unavailable")
    mocks.listComposioApps.mockResolvedValue({ err: failure })

    const catalog = renderWithClient(() => useComposioApps())

    await waitFor(() => expect(catalog().isError).toBe(true))
    expect(catalog().error).toBe(failure)
  })

  it.each([true, false])(
    "reconnect targets the selected account without allocating or prematurely completing (%s)",
    async (success) => {
      const response = {
        redirectUrl: "https://connect.composio.dev/link",
        connectedAccountId: "ca-existing",
      }
      mocks.reconnectComposioConnection.mockResolvedValue(
        success ? { ok: response } : { err: new Error("Unavailable") }
      )
      const connect = renderWithClient(() => useConnectComposioApp())
      const operation = connect().mutate({
        slug: "confluence",
        connectionId: "ca-existing",
      })
      if (success) await expect(operation).resolves.toEqual(response)
      else await expect(operation).rejects.toThrow("Unavailable")
      expect(mocks.reconnectComposioConnection).toHaveBeenCalledWith(
        "user-1",
        "confluence",
        "ca-existing"
      )
      expect(mocks.connectComposioApp).not.toHaveBeenCalled()
      expect(mocks.trackCompletion).not.toHaveBeenCalled()
      // Even a failed request may have moved the account to INITIATED, so the
      // account must already be known as saved (DITTO-4062).
      expect(
        JSON.parse(localStorage.getItem("apps:saved-composio:user-1") ?? "[]")
      ).toEqual(["ca-existing"])
    }
  )

  it("retains the initiating chat when verifying a reconnect", async () => {
    mocks.reconnectComposioConnection.mockResolvedValue({
      ok: {
        redirectUrl: "https://connect.composio.dev/link",
        connectedAccountId: "ca-reconnect-origin",
      },
    })
    const connect = renderWithClient(() => useConnectComposioApp())
    const replyTarget = { threadId: "romanee", kgID: "" }
    await connect().mutate({
      slug: "outlook",
      connectionId: "ca-reconnect-origin",
      verifyReconnect: true,
      replyTarget,
    })
    expect(mocks.trackCompletion).toHaveBeenCalledWith(
      "outlook",
      "ca-reconnect-origin",
      undefined,
      true,
      replyTarget
    )
  })

  it("connects and invalidates every catalog that exposes app tools", async () => {
    const response = {
      redirectUrl: "https://app.composio.dev/link/lt_123",
      connectedAccountId: "ca_123",
    }
    mocks.connectComposioApp.mockResolvedValue({ ok: response })
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const connect = renderWithClient(() => useConnectComposioApp())

    await expect(
      connect().mutate({ slug: "gmail", alias: "Work" })
    ).resolves.toEqual(response)

    expect(mocks.connectComposioApp).toHaveBeenCalledWith("user-1", "gmail", {
      alias: "Work",
    })
    // The refresh runs just after the action settles (see the next test).
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: [COMPOSIO_APPS_QUERY_KEY],
      })
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["automation-tools"],
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-tools"] })
  })

  // DITTO-1937: the catalog is persisted, so a reload restores it with its old
  // fetch time. Within staleTime that copy was shown as current, and the app
  // finished connecting in another window still read "Connect" after reloads.
  it("revalidates a restored catalog on mount and when the tab regains focus", async () => {
    const restored = {
      apps: [{ slug: "notion", connectionStatus: "available" }],
      total: 1,
      categories: [],
    }
    queryClient.setQueryData(
      [COMPOSIO_APPS_QUERY_KEY, "user-1", "", "", "", false, "popular", 50, ""],
      { pages: [restored], pageParams: [""] },
      // Restored from IndexedDB a minute after it was fetched.
      { updatedAt: Date.now() - 60_000 }
    )
    mocks.listComposioApps.mockResolvedValue({ ok: firstPage })
    const catalog = renderWithClient(() => useComposioApps())

    await waitFor(() => expect(catalog().data?.pages[0]?.total).toBe(1432))
    expect(mocks.listComposioApps).toHaveBeenCalledTimes(1)
    // Back from the hosted window inside the fresh window: still refetched.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => expect(mocks.listComposioApps).toHaveBeenCalledTimes(2))
    focusManager.setFocused(undefined)
  })

  // DITTO-1937: Solid Query runs mutate() as a Solid action, and isPending is
  // the action's optimistic flight, so it clears only when every async read the
  // action touched settles. A catalog refetch started inside it held "Opening…"
  // on the connect card for as long as the catalog kept refetching.
  it("settles the connect action while the refreshed catalog is still loading", async () => {
    const response = {
      redirectUrl: "https://app.composio.dev/link/lt_123",
      connectedAccountId: "ca_123",
    }
    mocks.connectComposioApp.mockResolvedValue({ ok: response })
    mocks.listComposioApps
      .mockResolvedValueOnce({ ok: firstPage })
      .mockReturnValue(new Promise(() => {}))
    let connect!: ReturnType<typeof useConnectComposioApp>
    let catalog!: ReturnType<typeof useComposioApps>
    const Harness = () => {
      catalog = useComposioApps()
      connect = useConnectComposioApp()
      return (
        <span data-testid="state">
          {connect.isPending ? "opening" : "ready"}:
          {String(catalog.data?.pages[0]?.total ?? 0)}
        </span>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(view.getByTestId("state").textContent).toBe("ready:1432")
    )

    await expect(connect.mutate({ slug: "notion" })).resolves.toEqual(response)
    await waitFor(() => expect(mocks.listComposioApps).toHaveBeenCalledTimes(2))

    await waitFor(() =>
      expect(view.getByTestId("state").textContent).toBe("ready:1432")
    )
    expect(connect.isPending).toBe(false)
  })

  it("does not track an old account's pending connection after an account switch", async () => {
    let finish!: (value: unknown) => void
    mocks.connectComposioApp.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const connect = renderWithClient(() => useConnectComposioApp())
    const request = connect().mutate({ slug: "outlook" })
    await waitFor(() =>
      expect(mocks.connectComposioApp).toHaveBeenCalledWith(
        "user-1",
        "outlook",
        {}
      )
    )
    mocks.uid = "user-2"
    finish({
      ok: {
        redirectUrl: "https://app.composio.dev/link/old",
        connectedAccountId: "ca-old",
      },
    })
    await expect(request).rejects.toThrow("The signed-in account changed.")
    expect(mocks.trackCompletion).not.toHaveBeenCalled()
  })

  it("reserves the same app across separate mutation instances before the response", async () => {
    let finish!: (value: unknown) => void
    mocks.connectComposioApp.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const first = renderWithClient(() => useConnectComposioApp())
    const second = renderWithClient(() => useConnectComposioApp())
    const pending = first().mutate({ slug: "outlook" })
    await waitFor(() =>
      expect(mocks.connectComposioApp).toHaveBeenCalledTimes(1)
    )
    await expect(second().mutate({ slug: "outlook" })).rejects.toThrow(
      "Finish the current account connection"
    )
    expect(mocks.connectComposioApp).toHaveBeenCalledTimes(1)
    finish({
      ok: {
        redirectUrl: "https://app.composio.dev/link/new",
        connectedAccountId: "ca-reserved",
      },
    })
    await pending
  })
  it("releases a failed request reservation so another button can retry", async () => {
    mocks.connectComposioApp
      .mockRejectedValueOnce(new Error("failed"))
      .mockResolvedValueOnce({
        ok: {
          redirectUrl: "https://app.composio.dev/link/new",
          connectedAccountId: "ca-retried",
        },
      })
    const first = renderWithClient(() => useConnectComposioApp())
    const second = renderWithClient(() => useConnectComposioApp())
    await expect(first().mutate({ slug: "outlook" })).rejects.toThrow("failed")
    await expect(second().mutate({ slug: "outlook" })).resolves.toMatchObject({
      connectedAccountId: "ca-retried",
    })
    expect(mocks.connectComposioApp).toHaveBeenCalledTimes(2)
  })

  it("disconnects, clears pending completion polling, and invalidates every catalog that exposes app tools", async () => {
    mocks.disconnectComposioApp.mockResolvedValue({ ok: { success: true } })
    localStorage.setItem(
      "apps:pending-composio:user-1",
      JSON.stringify([
        {
          slug: "gmail",
          id: "ca_123",
          started: Date.now(),
          authorizing: true,
        },
        {
          slug: "notion",
          id: "ca_keep",
          started: Date.now(),
          authorizing: true,
        },
      ])
    )
    localStorage.setItem(
      "apps:saved-composio:user-1",
      JSON.stringify(["ca_123", "ca_keep"])
    )
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const disconnect = renderWithClient(() => useDisconnectComposioApp())

    await expect(
      disconnect().mutate({ slug: "gmail", connectionId: "ca_123" })
    ).resolves.toEqual({ success: true })

    expect(mocks.disconnectComposioApp).toHaveBeenCalledWith(
      "user-1",
      "gmail",
      "ca_123"
    )
    const remaining = JSON.parse(
      localStorage.getItem("apps:pending-composio:user-1") ?? "[]"
    ) as Array<{ id: string }>
    expect(remaining.map((row) => row.id)).toEqual(["ca_keep"])
    expect(
      JSON.parse(localStorage.getItem("apps:saved-composio:user-1") ?? "[]")
    ).toEqual(["ca_keep"])
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: [COMPOSIO_APPS_QUERY_KEY],
      })
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["automation-tools"],
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-tools"] })
  })

  // DITTO-3487: the row and the "Needs attention" count kept the disconnected
  // account until a reload, because the refetch held the disconnect open.
  it("shows a disconnect at once while the refreshed catalog is still loading", async () => {
    const account = (id: string) => ({ id, alias: id })
    const page = (total: number) => ({
      ok: {
        apps: [
          {
            slug: "zoom",
            connectionStatus: "needs_attention",
            connections: [account("ca_zoom")],
          },
          {
            slug: "gmail",
            connectionStatus: "needs_attention",
            connections: [account("ca_1"), account("ca_2")],
          },
        ],
        total,
        categories: [],
      },
    })
    mocks.disconnectComposioApp.mockResolvedValue({ ok: { success: true } })
    let refreshing = false
    mocks.listComposioApps.mockImplementation(
      (_uid: string, params: { status?: string }) =>
        refreshing
          ? new Promise(() => {})
          : Promise.resolve(page(params.status ? 13 : 1432))
    )
    let disconnect!: ReturnType<typeof useDisconnectComposioApp>
    const Harness = () => {
      const all = useComposioApps()
      const attention = useComposioApps(() => ({ status: "needs_attention" }))
      disconnect = useDisconnectComposioApp()
      const rows = (query: typeof all) =>
        queryData(query)
          ?.pages[0]?.apps.map(
            (a) => `${a.slug} ${a.connectionStatus} ${a.connections.length}`
          )
          .join(", ")
      return (
        <>
          <span data-testid="busy">{String(disconnect.isPending)}</span>
          <span data-testid="all">
            {queryData(all)?.pages[0]?.total}: {rows(all)}
          </span>
          <span data-testid="attention">
            {queryData(attention)?.pages[0]?.total}: {rows(attention)}
          </span>
        </>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    const text = (id: string) => view.getByTestId(id).textContent
    await waitFor(() => expect(text("attention")).toContain("13: zoom"))
    await waitFor(() => expect(text("all")).toContain("1432: zoom"))
    refreshing = true

    await disconnect.mutate({ slug: "zoom", connectionId: "ca_zoom" })

    await waitFor(() =>
      expect(text("attention")).toBe("12: gmail needs_attention 2")
    )
    expect(text("all")).toBe("1432: zoom available 0, gmail needs_attention 2")
    expect(text("busy")).toBe("false")

    // Other accounts keep the app listed; the refetch decides its status.
    await disconnect.mutate({ slug: "gmail", connectionId: "ca_1" })
    await waitFor(() =>
      expect(text("attention")).toBe("12: gmail needs_attention 1")
    )
  })

  it("updates an account alias and invalidates app tool catalogs", async () => {
    mocks.updateComposioConnectionAlias.mockResolvedValue({
      ok: { success: true },
    })
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const updateAlias = renderWithClient(() =>
      useUpdateComposioConnectionAlias()
    )

    await expect(
      updateAlias().mutate({
        slug: "gmail",
        connectionId: "ca_123",
        alias: "Work",
      })
    ).resolves.toEqual({ success: true })

    expect(mocks.updateComposioConnectionAlias).toHaveBeenCalledWith(
      "user-1",
      "gmail",
      "ca_123",
      "Work"
    )
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: [COMPOSIO_APPS_QUERY_KEY],
      })
    )
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-tools"] })
  })

  it("stops 3s catalog refetch polling when a connecting app's OAuth popup was abandoned (DITTO-3705)", async () => {
    vi.useFakeTimers()
    try {
      const connectingPage = {
        apps: [
          {
            slug: "googlecalendar",
            name: "Google Calendar",
            description: "Manage calendar events.",
            categories: ["calendar"],
            toolCount: 47,
            triggerCount: 0,
            authSchemes: ["OAUTH2"],
            noAuth: false,
            iconUrl: "https://assets.example.com/gcal.png",
            source: "composio" as const,
            connections: [
              { id: "ca-gcal", status: "INITIATED" as const, alias: "" },
            ],
            connectionStatus: "connecting" as const,
            maxConnections: 10,
          },
        ],
        total: 1,
        categories: ["calendar"],
      }
      mocks.listComposioApps.mockResolvedValue({ ok: connectingPage })

      // While actively authorizing, catalog polls every 3s.
      localStorage.setItem(
        "apps:pending-composio:user-1",
        JSON.stringify([
          {
            slug: "googlecalendar",
            id: "ca-gcal",
            started: Date.now(),
            authorizing: true,
          },
        ])
      )
      renderWithClient(() => useComposioApps())
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.listComposioApps).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(3_100)
      expect(mocks.listComposioApps).toHaveBeenCalledTimes(2)

      // Once popup is closed/abandoned (authorizing: false) and on reload, 3s polling stops.
      cleanup()
      queryClient.clear()
      mocks.listComposioApps.mockClear()
      localStorage.setItem(
        "apps:pending-composio:user-1",
        JSON.stringify([
          {
            slug: "googlecalendar",
            id: "ca-gcal",
            started: Date.now(),
            authorizing: false,
          },
        ])
      )
      renderWithClient(() => useComposioApps())
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.listComposioApps).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(12_000)
      expect(mocks.listComposioApps).toHaveBeenCalledTimes(1)
    } finally {
      localStorage.clear()
      vi.useRealTimers()
    }
  })

  it("asks only about the connecting app once several pages are loaded", async () => {
    vi.useFakeTimers()
    try {
      let status = "connecting"
      const calendar = () => ({
        slug: "googlecalendar",
        connectionStatus: status,
        connections: [],
      })
      mocks.listComposioApps.mockImplementation(
        async (_uid: string, params: { cursor?: string; slugs?: string[] }) =>
          params.slugs
            ? { ok: { ...secondPage, apps: [calendar()] } }
            : params.cursor
              ? { ok: secondPage }
              : { ok: { ...firstPage, apps: [calendar()] } }
      )
      const requests = () => {
        const made = mocks.listComposioApps.mock.calls.map(
          ([, params]) =>
            params.slugs?.join(",") ?? `page:${params.cursor ?? "first"}`
        )
        mocks.listComposioApps.mockClear()
        return made
      }
      const catalog = renderWithClient(() => useComposioApps())
      await vi.advanceTimersByTimeAsync(0)
      expect(requests()).toEqual(["page:first"])
      // One page is as cheap to read as the app alone.
      await vi.advanceTimersByTimeAsync(3_100)
      expect(requests()).toEqual(["page:first"])

      void catalog().fetchNextPage()
      await vi.advanceTimersByTimeAsync(0)
      expect(requests()).toEqual(["page:cursor-2", "googlecalendar"])
      await vi.advanceTimersByTimeAsync(6_100)
      expect(requests()).toEqual(["googlecalendar", "googlecalendar"])

      // Connected: the lists are read once more, and the polling ends.
      status = "connected"
      await vi.advanceTimersByTimeAsync(3_000)
      expect(requests()).toEqual([
        "googlecalendar",
        "page:first",
        "page:cursor-2",
      ])
      expect(catalog().data?.pages[0]?.apps[0]?.connectionStatus).toBe(
        "connected"
      )
      await vi.advanceTimersByTimeAsync(12_000)
      expect(requests()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})
