/// <reference lib="dom" />
// Regression tests for PR #2078 P1 finding 2: useGraphShares (and its neighbors
// useGraphKeys / useGraphKeyThreads) captured `appId()` statically in their
// queryKey and url, so a mounted access manager kept showing graph A's ACL
// after the user switched to graph B while mutations acted on B. These tests
// run the REAL useDittoQuery against a mocked fetch layer and assert that
// switching the accessor A -> B changes both the request URL and the cache key.
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  requestedUrls: [] as string[],
  responseFor: (_url: string): unknown => ({ shares: [] }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

// useDittoQuery -> fetchDittoAPIOrThrow -> fetchWithDittoHeaders. Mock the
// bottom fetch layer so the url function form is resolved exactly like
// production (fetchWithDittoHeaders calls the builder per request).
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: async (
    urlOrBuilder: string | ((userId: string) => string)
  ) => {
    const url =
      typeof urlOrBuilder === "function" ? urlOrBuilder("user-1") : urlOrBuilder
    const requestPath = url.startsWith("http") ? new URL(url).pathname : url
    mocks.requestedUrls.push(requestPath)
    return new Response(JSON.stringify(mocks.responseFor(requestPath)), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  },
  fetchWithDittoHeadersForUser: async (
    _user: unknown,
    urlOrBuilder: string | ((userId: string) => string)
  ) => {
    const url =
      typeof urlOrBuilder === "function" ? urlOrBuilder("user-1") : urlOrBuilder
    const requestPath = url.startsWith("http") ? new URL(url).pathname : url
    mocks.requestedUrls.push(requestPath)
    return new Response(JSON.stringify(mocks.responseFor(requestPath)), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  },
}))

import { useGraphKeys, useGraphKeyThreads, useGraphShares } from "./useAppStore"

let queryClient: QueryClient

function renderQueryHook<T>(hook: () => T): T {
  let result!: T
  const Harness = () => {
    result = hook()
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  return result
}

function cacheKeys(): readonly (readonly unknown[])[] {
  return queryClient
    .getQueryCache()
    .getAll()
    .map((q) => q.queryKey)
}

beforeEach(() => {
  mocks.requestedUrls.length = 0
  mocks.responseFor = () => ({ shares: [] })
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("useGraphShares", () => {
  it("refetches from the new graph's URL under a new cache key when the accessor switches A -> B", async () => {
    mocks.responseFor = (url) =>
      url.includes("graph-a")
        ? {
            shares: [
              {
                id: "share-a",
                subjectType: "user",
                subjectId: "u",
                role: "viewer",
              },
            ],
          }
        : {
            shares: [
              {
                id: "share-b",
                subjectType: "user",
                subjectId: "u",
                role: "editor",
              },
            ],
          }

    const [appId, setAppId] = createSignal("graph-a")
    const query = renderQueryHook(() => useGraphShares(appId))

    await waitFor(() => {
      expect(query.data?.shares[0]?.id).toBe("share-a")
    })
    expect(mocks.requestedUrls).toEqual(["/api/v5/graphs/graph-a/shares"])
    expect(cacheKeys()).toContainEqual(["graphShares", "graph-a", "user-1"])

    setAppId("graph-b")

    await waitFor(() => {
      expect(query.data?.shares[0]?.id).toBe("share-b")
    })
    expect(mocks.requestedUrls).toEqual([
      "/api/v5/graphs/graph-a/shares",
      "/api/v5/graphs/graph-b/shares",
    ])
    // Distinct cache entries per graph — the share mutations invalidate
    // ["graphShares", appId()], which must match the active query's key.
    expect(cacheKeys()).toContainEqual(["graphShares", "graph-a", "user-1"])
    expect(cacheKeys()).toContainEqual(["graphShares", "graph-b", "user-1"])
  })

  it("URL-encodes the reactive app id", async () => {
    const [appId, setAppId] = createSignal("graph a")
    renderQueryHook(() => useGraphShares(appId))

    await waitFor(() => {
      expect(mocks.requestedUrls).toContain("/api/v5/graphs/graph%20a/shares")
    })

    setAppId("graph/b")
    await waitFor(() => {
      expect(mocks.requestedUrls).toContain("/api/v5/graphs/graph%2Fb/shares")
    })
  })
})

describe("useGraphKeys", () => {
  it("tracks the appId accessor in both URL and cache key", async () => {
    mocks.responseFor = () => ({ keys: [] })
    const [appId, setAppId] = createSignal("graph-a")
    renderQueryHook(() => useGraphKeys(appId))

    await waitFor(() => {
      expect(mocks.requestedUrls).toContain(
        "/api/v5/admin/apps/graph-a/graph-keys"
      )
    })

    setAppId("graph-b")

    await waitFor(() => {
      expect(mocks.requestedUrls).toContain(
        "/api/v5/admin/apps/graph-b/graph-keys"
      )
    })
    expect(cacheKeys()).toContainEqual(["graphKeys", "graph-a", "user-1"])
    expect(cacheKeys()).toContainEqual(["graphKeys", "graph-b", "user-1"])
  })
})

describe("useGraphKeyThreads", () => {
  it("tracks both accessors in both URL and cache key", async () => {
    mocks.responseFor = () => ({ threads: [] })
    const [appId, setAppId] = createSignal("graph-a")
    const [keyId, setKeyId] = createSignal(1)
    renderQueryHook(() =>
      useGraphKeyThreads(appId as Accessor<string>, keyId as Accessor<number>)
    )

    await waitFor(() => {
      expect(mocks.requestedUrls).toContain(
        "/api/v5/admin/apps/graph-a/graph-keys/1/threads"
      )
    })

    setAppId("graph-b")
    setKeyId(2)

    await waitFor(() => {
      expect(mocks.requestedUrls).toContain(
        "/api/v5/admin/apps/graph-b/graph-keys/2/threads"
      )
    })
    expect(cacheKeys()).toContainEqual([
      "graphKeyThreads",
      "graph-a",
      1,
      "user-1",
    ])
    expect(cacheKeys()).toContainEqual([
      "graphKeyThreads",
      "graph-b",
      2,
      "user-1",
    ])
  })
})
