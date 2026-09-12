/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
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
  disconnectComposioApp: vi.fn(),
  updateComposioConnectionAlias: vi.fn(),
}))

vi.mock("@/api/composio", () => ({
  listComposioApps: mocks.listComposioApps,
  connectComposioApp: mocks.connectComposioApp,
  disconnectComposioApp: mocks.disconnectComposioApp,
  updateComposioConnectionAlias: mocks.updateComposioConnectionAlias,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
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
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.listComposioApps.mockReset()
    mocks.connectComposioApp.mockReset()
    mocks.disconnectComposioApp.mockReset()
    mocks.updateComposioConnectionAlias.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.useRealTimers()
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

  it("polls pending accounts only while the hosted connection is open", async () => {
    mocks.listComposioApps.mockResolvedValue({
      ok: { ...firstPage, apps: [{ connectionStatus: "connecting" }] },
    })
    const [options, setOptions] = createSignal<UseComposioAppsOptions>({})
    const catalog = renderWithClient(() => useComposioApps(options))
    await waitFor(() => expect(catalog().isPlaceholderData).toBe(false))

    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(45_000)
    expect(mocks.listComposioApps).toHaveBeenCalledTimes(1)
    setOptions({ pollConnections: true })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mocks.listComposioApps).toHaveBeenCalledTimes(2)
    setOptions({ pollConnections: false })
    await vi.advanceTimersByTimeAsync(45_000)
    expect(mocks.listComposioApps).toHaveBeenCalledTimes(2)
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
      connect().mutateAsync({ slug: "gmail", alias: "Work" })
    ).resolves.toEqual(response)

    expect(mocks.connectComposioApp).toHaveBeenCalledWith("user-1", "gmail", {
      alias: "Work",
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: [COMPOSIO_APPS_QUERY_KEY],
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["automation-tools"],
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-tools"] })
  })

  it("disconnects and invalidates every catalog that exposes app tools", async () => {
    mocks.disconnectComposioApp.mockResolvedValue({ ok: { success: true } })
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const disconnect = renderWithClient(() => useDisconnectComposioApp())

    await expect(
      disconnect().mutateAsync({ slug: "gmail", connectionId: "ca_123" })
    ).resolves.toEqual({ success: true })

    expect(mocks.disconnectComposioApp).toHaveBeenCalledWith(
      "user-1",
      "gmail",
      "ca_123"
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: [COMPOSIO_APPS_QUERY_KEY],
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["automation-tools"],
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-tools"] })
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
      updateAlias().mutateAsync({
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
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: [COMPOSIO_APPS_QUERY_KEY],
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-tools"] })
  })
})
