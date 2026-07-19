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
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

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
    // useAuth()'s user — kept separate from firebase's currentUser so the
    // authenticated test can prove the builder still resolves the uid from
    // the fetch layer (firebase), not from a premature resolution in the hook.
    authHookUser: null as { uid: string } | null,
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
  useAuth: () => ({ user: () => mocks.authHookUser }),
}))

globalThis.fetch = mocks.mockFetch as unknown as typeof fetch

import { useDittoQuery } from "./useDittoQuery"

const ConsentSchema = z.object({
  consentRequest: z.object({ consentID: z.string() }),
})

const UserSchema = z.object({ uid: z.string() })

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
    expect(query.data?.consentRequest.consentID).toBe("consent-123")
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
      expect(query.data?.consentRequest.consentID).toBe("consent-a")
    })

    setConsentId("consent-b")

    await waitFor(() => {
      expect(query.data?.consentRequest.consentID).toBe("consent-b")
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
  it("still resolves through the fetch layer's user-ID builder, unchanged", async () => {
    // Distinct uids on purpose: the query key uses useAuth()'s uid, but the
    // URL must be built from firebase's currentUser inside the fetch layer.
    // If useDittoQuery wrongly pre-resolved the builder, the URL would carry
    // the useAuth uid (or "") instead of the firebase uid.
    mocks.authHookUser = { uid: "authhook-uid" }
    mocks.auth.currentUser = {
      uid: "firebase-uid",
      email: "user@test.com",
      getIdToken: vi.fn().mockResolvedValue("token-abc"),
    }
    mocks.mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ uid: "firebase-uid" }), {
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
      "http://localhost:3400/api/v2/users/firebase-uid",
    ])
    expect(requestHeaders(0).get("Authorization")).toBe("Bearer token-abc")
    expect(requestHeaders(0).get("X-Email")).toBe("user@test.com")
    // Authenticated key still gets the useAuth uid appended.
    expect(cacheKeys()).toContainEqual(["user", "authhook-uid"])
  })
})
