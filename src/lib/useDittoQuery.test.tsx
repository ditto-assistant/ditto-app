/// <reference lib="dom" />
// Regression tests for PR #2085 P1: a requiresAuth: false query using the
// function-URL form (the AppConsent /apps/consent/:id path) must NOT be routed
// through fetchWithDittoHeaders' user-ID-builder branch, which synthesizes a
// 401 whenever nobody is signed in. useDittoQuery now resolves public function
// URLs to plain strings inside its reactive options scope, so:
//   - the request fires while signed out (no synthetic 401), and
//   - the URL + cache key still track the signal the url function reads.
// These tests run the REAL useDittoQuery -> fetchDittoAPI -> fetchWithDittoHeaders
// stack; only firebase auth, useAuth, and global fetch are mocked.
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/solid-query"
import { createSignal, Loading, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { DittoHTTPError } from "@/types/errors"

type MockUser = {
  uid: string
  email: string | null
  getIdToken: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => {
  const auth = {
    currentUser: null as MockUser | null,
    onAuthStateChanged: vi.fn(),
    app: { name: "[DEFAULT]" },
  }
  const mockFetch = vi.fn()
  return {
    auth,
    mockFetch,
    authHookUser: null as MockUser | null,
    authHookUserAccessor: () => mocks.authHookUser,
  }
})

vi.mock("@/lib/firebase", () => ({
  auth: mocks.auth,
  getActiveAuth: () => mocks.auth,
}))

vi.mock("@/lib/deviceId", () => ({
  getDeviceID: () => "test-device-id",
  APP_VERSION: "1.0.0-test",
}))

vi.mock("@/lib/platform", () => ({
  getPlatformString: () => "web",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.authHookUserAccessor }),
}))

globalThis.fetch = mocks.mockFetch as unknown as typeof fetch

import { queryData } from "./queryData"
import { useDittoQuery } from "./useDittoQuery"
import { invalidateBillingQueries } from "./invalidateBillingQueries"

const ConsentSchema = z.object({
  consentRequest: z.object({ consentID: z.string() }),
})

const UserSchema = z.object({ uid: z.string() })
const GraphSchema = z.object({ graph: z.string() })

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

function requestedUrls(): string[] {
  return mocks.mockFetch.mock.calls.map((call) => call[0] as string)
}

function requestHeaders(callIndex: number): Headers {
  return (mocks.mockFetch.mock.calls[callIndex][1] as RequestInit)
    .headers as Headers
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.currentUser = null
  mocks.authHookUser = null
  mocks.authHookUserAccessor = () => mocks.authHookUser
  // Signed-out default: waitForAuthReady falls through to onAuthStateChanged.
  mocks.auth.onAuthStateChanged = vi.fn(
    (callback: (user: MockUser | null) => void) => {
      Promise.resolve().then(() => callback(mocks.auth.currentUser))
      return vi.fn()
    }
  )
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("useDittoQuery public function URL (requiresAuth: false)", () => {
  // Mirrors AppConsent's consent query exactly.
  function useConsentQuery(consentId: () => string) {
    return useDittoQuery({
      queryKey: () => ["consentRequest", consentId()],
      url: () => `/api/v5/consent-requests/${encodeURIComponent(consentId())}`,
      schema: ConsentSchema,
      requiresAuth: false,
      enabled: () => consentId().length > 0,
      staleTime: 0,
    })
  }

  it("fires the request while signed out with the resolved string URL — no synthetic 401", async () => {
    // Nobody signed in anywhere: useAuth() null AND firebase currentUser null.
    mocks.mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({ consentRequest: { consentID: "consent-123" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const [consentId] = createSignal("consent-123")
    const query = renderQueryHook(() => useConsentQuery(consentId))

    // The signed-out fetch actually reaches the network layer (before the
    // fix, fetchWithDittoHeaders short-circuited with a synthetic 401 and
    // never called fetch at all).
    await waitFor(() => {
      expect(query.isSuccess).toBe(true)
    })
    expect(queryData(query)?.consentRequest.consentID).toBe("consent-123")
    expect(query.isError).toBe(false)

    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)
    expect(requestedUrls()).toEqual([
      "http://localhost:3400/api/v5/consent-requests/consent-123",
    ])
    // Public signed-out request: no Authorization header attached.
    expect(requestHeaders(0).get("Authorization")).toBeNull()
    // No userId appended to a public query's cache key.
    expect(cacheKeys()).toContainEqual(["consentRequest", "consent-123"])
  })

  it("stays reactive: re-keys and refetches when the accessor changes", async () => {
    mocks.mockFetch.mockImplementation((url: string) => {
      const id = url.split("/").pop()
      return Promise.resolve(
        new Response(JSON.stringify({ consentRequest: { consentID: id } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    })

    const [consentId, setConsentId] = createSignal("consent-a")
    const query = renderQueryHook(() => useConsentQuery(consentId))

    await waitFor(() => {
      expect(queryData(query)?.consentRequest.consentID).toBe("consent-a")
    })

    setConsentId("consent-b")

    await waitFor(() => {
      expect(queryData(query)?.consentRequest.consentID).toBe("consent-b")
    })
    expect(requestedUrls()).toEqual([
      "http://localhost:3400/api/v5/consent-requests/consent-a",
      "http://localhost:3400/api/v5/consent-requests/consent-b",
    ])
    expect(cacheKeys()).toContainEqual(["consentRequest", "consent-a"])
    expect(cacheKeys()).toContainEqual(["consentRequest", "consent-b"])
  })
})

describe("useDittoQuery authenticated function URL (requiresAuth default)", () => {
  it("does not suspend an already-rendered user query when Firebase publishes a new object for the same uid", async () => {
    const firstUser: MockUser = {
      uid: "same-user",
      email: "user@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-one"),
    }
    const refreshedUser: MockUser = {
      uid: "same-user",
      email: "user@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-two"),
    }
    const [authUser, setAuthUser] = createSignal<MockUser | null>(firstUser)
    mocks.authHookUserAccessor = authUser
    mocks.auth.currentUser = firstUser
    mocks.mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ uid: "same-user" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    let fallbackMounts = 0
    const SettingsAccountShell = () => {
      const query = useDittoQuery({
        queryKey: "user",
        url: (userId) => `/api/v2/users/${userId}`,
        schema: UserSchema,
        staleTime: 30_000,
        placeholderData: (previousData) => previousData,
      })
      return (
        <Loading
          fallback={
            <span ref={() => (fallbackMounts += 1)}>settings loading</span>
          }
        >
          <Show when={!query.isPending}>
            <span data-testid="account-uid">{query.data?.uid}</span>
          </Show>
        </Loading>
      )
    }

    const screen = render(() => (
      <QueryClientProvider client={queryClient}>
        <SettingsAccountShell />
      </QueryClientProvider>
    ))
    await waitFor(() => {
      expect(screen.getByTestId("account-uid").textContent).toBe("same-user")
    })
    const initialFallbackMounts = fallbackMounts

    // Firebase can publish a fresh User instance during a token/session refresh
    // without changing uid. The cache key and URL stay identical, so this must
    // not make AccountTabContent's guarded data read suspend its Settings shell.
    setAuthUser(refreshedUser)

    await waitFor(() => {
      expect(screen.getByTestId("account-uid").textContent).toBe("same-user")
    })
    expect(fallbackMounts).toBe(initialFallbackMounts)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)
  })

  it("captures the same authenticated principal for the cache key and URL", async () => {
    mocks.authHookUser = {
      uid: "authhook-uid",
      email: "user@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-abc"),
    }
    // A stale Firebase singleton must not redirect a query captured for the
    // hook's authenticated account.
    mocks.auth.currentUser = {
      uid: "stale-firebase-uid",
      email: "stale@test.com",
      getIdToken: vi.fn().mockResolvedValue("stale-token"),
    }
    mocks.mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ uid: "authhook-uid" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const query = renderQueryHook(() =>
      useDittoQuery({
        queryKey: "user",
        url: (userId) => `/api/v2/users/${userId}`,
        schema: UserSchema,
      })
    )

    await waitFor(() => {
      expect(query.isSuccess).toBe(true)
    })
    expect(requestedUrls()).toEqual([
      "http://localhost:3400/api/v2/users/authhook-uid",
    ])
    expect(requestHeaders(0).get("Authorization")).toBe("Bearer token-abc")
    expect(requestHeaders(0).get("X-Email")).toBeNull()
    // Authenticated key still gets the useAuth uid appended.
    expect(cacheKeys()).toContainEqual(["user", "authhook-uid"])
  })

  it("keeps delayed A→B→A graph requests under their matching cache keys", async () => {
    const tokenResolvers: Array<(token: string) => void> = []
    const getIdToken = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          tokenResolvers.push(resolve)
        })
    )
    mocks.authHookUser = {
      uid: "user-1",
      email: "user@test.com",
      getIdToken,
    }
    mocks.auth.currentUser = mocks.authHookUser
    mocks.mockFetch.mockImplementation((url: string) => {
      const graph = url.split("/").pop()
      return Promise.resolve(
        new Response(JSON.stringify({ graph }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    })

    const [graph, setGraph] = createSignal("graph-a")
    const useGraphQuery = (selectedGraph: () => string) =>
      useDittoQuery({
        queryKey: () => ["graph", selectedGraph()],
        url: (userId) => `/api/v5/users/${userId}/graphs/${selectedGraph()}`,
        schema: GraphSchema,
      })
    // Keep an observer on A while the interactive observer moves to B so the
    // delayed A request is not cancelled merely because its view switched.
    renderQueryHook(() => ({
      active: useGraphQuery(graph),
      pinnedA: useGraphQuery(() => "graph-a"),
    }))

    await waitFor(() => expect(getIdToken).toHaveBeenCalledTimes(1))
    setGraph("graph-b")
    await waitFor(() => expect(getIdToken).toHaveBeenCalledTimes(2))

    // Finish A while the live signal points at B. A delayed URL builder would
    // now fetch graph-b and poison graph-a's cache entry.
    tokenResolvers[0]?.("token-a")
    await waitFor(() => {
      expect(queryClient.getQueryData(["graph", "graph-a", "user-1"])).toEqual({
        graph: "graph-a",
      })
    })

    setGraph("graph-a")
    tokenResolvers[1]?.("token-b")
    await waitFor(() => {
      expect(queryClient.getQueryData(["graph", "graph-a", "user-1"])).toEqual({
        graph: "graph-a",
      })
    })

    expect(requestedUrls()[0]).toBe(
      "http://localhost:3400/api/v5/users/user-1/graphs/graph-a"
    )
    expect(
      queryClient.getQueryData(["graph", "graph-b", "user-1"])
    ).toBeUndefined()
  })

  it.each([
    { label: "account", nextUid: "user-b", nextGraph: "graph-a" },
    { label: "graph", nextUid: "user-a", nextGraph: "graph-b" },
  ])(
    "keeps a late old $label response out of the active query",
    async ({ nextUid, nextGraph }) => {
      const makeUser = (uid: string): MockUser => ({
        uid,
        email: `${uid}@test.com`,
        getIdToken: vi.fn().mockResolvedValue(`token-${uid}`),
      })
      const [authUser, setAuthUser] = createSignal<MockUser | null>(
        makeUser("user-a")
      )
      const [graph, setGraph] = createSignal("graph-a")
      mocks.authHookUserAccessor = authUser
      mocks.auth.currentUser = authUser()

      let finishOld!: (response: Response) => void
      const oldResponse = new Promise<Response>((resolve) => {
        finishOld = resolve
      })
      const response = (value: string) =>
        new Response(JSON.stringify({ graph: value }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      mocks.mockFetch
        .mockImplementationOnce(() => oldResponse)
        .mockImplementationOnce(() => Promise.resolve(response("new-scope")))

      const query = renderQueryHook(() =>
        useDittoQuery({
          queryKey: () => ["late-switch", graph()],
          url: () => `/api/v5/chat-agents?kg=${graph()}`,
          schema: GraphSchema,
          staleTime: 30_000,
        })
      )
      await waitFor(() => expect(mocks.mockFetch).toHaveBeenCalledTimes(1))

      // Keep A observed so its response really completes after the switch,
      // instead of having the final observer's removal cancel the request.
      const pinnedOld = new QueryObserver(queryClient, {
        queryKey: ["late-switch", "graph-a", "user-a"],
        enabled: false,
      })
      const unpin = pinnedOld.subscribe(() => {})
      setAuthUser(makeUser(nextUid))
      setGraph(nextGraph)
      await waitFor(() => expect(queryData(query)?.graph).toBe("new-scope"))
      finishOld(response("old-scope"))
      await waitFor(() => {
        expect(
          queryClient.getQueryData(["late-switch", "graph-a", "user-a"])
        ).toEqual({ graph: "old-scope" })
      })
      expect(queryData(query)?.graph).toBe("new-scope")
      expect(
        queryClient.getQueryData(["late-switch", nextGraph, nextUid])
      ).toEqual({
        graph: "new-scope",
      })
      unpin()
    }
  )
})

it.each(["orgSpendControls", "companyCredits"])(
  "UID-scopes and invalidates authenticated %s org queries",
  async (family) => {
    mocks.authHookUser = { uid: "actor", email: null, getIdToken: vi.fn() }
    renderQueryHook(() =>
      useDittoQuery({
        queryKey: () => [family, "org-1"],
        url: "/api/v5/companies/org-1/billing",
        schema: z.unknown(),
        enabled: false,
      })
    )
    expect(cacheKeys()).toContainEqual([family, "org-1", "actor"])
    expect(cacheKeys()).not.toContainEqual([family, "org-1"])
    if (family === "companyCredits") {
      // Org ledgers refresh only for the orgs a billing action names.
      await invalidateBillingQueries(queryClient, "actor", ["org-2"])
      expect(
        queryClient.getQueryState([family, "org-1", "actor"])?.isInvalidated
      ).toBe(false)
    }
    await invalidateBillingQueries(queryClient, "actor", ["org-1"])
    expect(
      queryClient.getQueryState([family, "org-1", "actor"])?.isInvalidated
    ).toBe(true)
  }
)

describe("useDittoQuery polling and retry guards", () => {
  const StatusSchema = z.object({ status: z.string() })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([400, 402, 403, 404, 410, 422])(
    "stops polling immediately on terminal HTTP %i responses",
    async (status) => {
      vi.useFakeTimers()
      mocks.authHookUser = {
        uid: "poll-user",
        email: "poll@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-poll"),
      }
      mocks.auth.currentUser = mocks.authHookUser
      mocks.mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ status, message: "terminal" }), {
          status,
          headers: { "Content-Type": "application/json" },
        })
      )

      const query = renderQueryHook(() =>
        useDittoQuery({
          queryKey: ["poll-terminal", status],
          url: "/api/v5/items/missing",
          schema: StatusSchema,
          refetchInterval: 2_000,
          retry: 1,
        })
      )

      await vi.advanceTimersByTimeAsync(0)
      expect(query.isError).toBe(true)
      expect(mocks.mockFetch).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(20_000)
      expect(mocks.mockFetch).toHaveBeenCalledTimes(1)
    }
  )

  it("keeps polling after a recoverable 401 so credential revalidation can recover", async () => {
    vi.useFakeTimers()
    mocks.authHookUser = {
      uid: "poll-user",
      email: "poll@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-poll"),
    }
    mocks.auth.currentUser = mocks.authHookUser
    mocks.mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 401, message: "expired" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )

    const query = renderQueryHook(() =>
      useDittoQuery({
        queryKey: ["poll-401-recovery"],
        url: "/api/v5/items/auth-refresh",
        schema: StatusSchema,
        refetchInterval: (q) =>
          q.state.data?.status === "completed" ? false : 2_000,
      })
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(query.isError).toBe(true)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(query.isSuccess).toBe(true)
    expect(queryData(query)?.status).toBe("completed")
    expect(mocks.mockFetch).toHaveBeenCalledTimes(2)
  })

  it("stops polling when a previously running resource becomes 404", async () => {
    vi.useFakeTimers()
    mocks.authHookUser = {
      uid: "poll-user",
      email: "poll@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-poll"),
    }
    mocks.auth.currentUser = mocks.authHookUser
    mocks.mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "running" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValue(
        new Response(JSON.stringify({ status: 404, message: "not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        })
      )

    renderQueryHook(() =>
      useDittoQuery({
        queryKey: ["poll-deleted-midflight"],
        url: "/api/v5/items/live",
        schema: StatusSchema,
        refetchInterval: (q) =>
          q.state.data?.status === "completed" ? false : 2_000,
      })
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(2)

    // Retained data still says "running", but the 404 error must halt polling.
    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(2)
  })

  it("continues polling after transient 503 errors and recovers on 200", async () => {
    vi.useFakeTimers()
    mocks.authHookUser = {
      uid: "poll-user",
      email: "poll@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-poll"),
    }
    mocks.auth.currentUser = mocks.authHookUser
    mocks.mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 503, message: "unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )

    const query = renderQueryHook(() =>
      useDittoQuery({
        queryKey: ["poll-transient"],
        url: "/api/v5/items/flaky",
        schema: StatusSchema,
        refetchInterval: (q) =>
          q.state.data?.status === "completed" ? false : 2_000,
      })
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(query.isError).toBe(true)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(query.isSuccess).toBe(true)
    expect(queryData(query)?.status).toBe("completed")
    expect(mocks.mockFetch).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(2)
  })

  it("resumes polling when a manual refetch surfaces a transient error after a terminal fallback", async () => {
    vi.useFakeTimers()
    mocks.mockFetch
      .mockResolvedValueOnce(
        Response.json({ message: "missing" }, { status: 404 })
      )
      .mockResolvedValueOnce(
        Response.json({ message: "failed" }, { status: 500 })
      )
      .mockResolvedValueOnce(Response.json({ status: "ready" }))

    const query = renderQueryHook(() =>
      useDittoQuery({
        queryKey: ["poll-fallback-recovery"],
        url: "/api/v5/items/recovery",
        requiresAuth: false,
        schema: StatusSchema,
        fallback: { status: "idle" },
        fallbackOnError: (error) =>
          error instanceof DittoHTTPError && error.status === 404,
        refetchInterval: 2_000,
      })
    )

    await vi.advanceTimersByTimeAsync(4_000)
    expect(queryData(query)?.status).toBe("idle")
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)
    await query.refetch()
    await vi.advanceTimersByTimeAsync(0)
    expect(query.isError).toBe(true)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(3)
    expect(queryData(query)?.status).toBe("ready")
  })

  it("stops polling fallback queries after terminal 404 errors and rejects retry: true on 404", async () => {
    vi.useFakeTimers()
    mocks.authHookUser = {
      uid: "poll-user",
      email: "poll@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-poll"),
    }
    mocks.auth.currentUser = mocks.authHookUser
    mocks.mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ status: 404, message: "not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })
    )

    renderQueryHook(() =>
      useDittoQuery({
        queryKey: ["poll-fallback-404"],
        url: "/api/v5/items/fallback-missing",
        schema: StatusSchema,
        fallback: { status: "idle" },
        refetchInterval: 2_000,
      })
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)

    cleanup()
    mocks.mockFetch.mockClear()

    renderQueryHook(() =>
      useDittoQuery({
        queryKey: ["poll-retry-true-404"],
        url: "/api/v5/items/retry-true-missing",
        schema: StatusSchema,
        retry: true,
        refetchInterval: 2_000,
      })
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.mockFetch).toHaveBeenCalledTimes(1)
  })
})
