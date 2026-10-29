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
      const operation = connect().mutateAsync({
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
    }
  )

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

  it("does not track an old account's pending connection after an account switch", async () => {
    let finish!: (value: unknown) => void
    mocks.connectComposioApp.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const connect = renderWithClient(() => useConnectComposioApp())
    const request = connect().mutateAsync({ slug: "outlook" })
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
    const pending = first().mutateAsync({ slug: "outlook" })
    await waitFor(() =>
      expect(mocks.connectComposioApp).toHaveBeenCalledTimes(1)
    )
    await expect(second().mutateAsync({ slug: "outlook" })).rejects.toThrow(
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
    await expect(first().mutateAsync({ slug: "outlook" })).rejects.toThrow(
      "failed"
    )
    await expect(
      second().mutateAsync({ slug: "outlook" })
    ).resolves.toMatchObject({ connectedAccountId: "ca-retried" })
    expect(mocks.connectComposioApp).toHaveBeenCalledTimes(2)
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
