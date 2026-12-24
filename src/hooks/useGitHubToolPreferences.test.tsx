import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useGitHubToolPreferences } from "./useGitHubToolPreferences"

const mocks = vi.hoisted(() => {
  const state = {
    data: undefined as any,
    isPending: true,
    throwOnDataRead: false,
  }

  return {
    state,
    userQuery: {
      get data() {
        if (state.throwOnDataRead) {
          throw new Error("pending data read")
        }
        return state.data
      },
      get isLoading() {
        return state.isPending
      },
      get isPending() {
        return state.isPending
      },
    },
    updateUserPreferences: vi.fn(),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
  userQueryKey: (uid: string) => ["user", uid],
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

describe("useGitHubToolPreferences", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.state.data = undefined
    mocks.state.isPending = true
    mocks.state.throwOnDataRead = false
    mocks.updateUserPreferences.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderPreferences() {
    if (mocks.state.data)
      queryClient.setQueryData(["user", "user-1"], mocks.state.data)
    flush()
    let preferences!: ReturnType<typeof useGitHubToolPreferences>

    const Harness = () => {
      preferences = useGitHubToolPreferences()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => preferences
  }

  it("returns defaults without reading pending user data", () => {
    mocks.state.throwOnDataRead = true

    const preferences = renderPreferences()

    expect(preferences().githubTools()).toBe(true)
    expect(preferences().githubReadOnly()).toBe(false)
  })

  it("reads saved GitHub tool preferences after the user query resolves", () => {
    mocks.state.isPending = false
    mocks.state.data = {
      preferences: {
        tools: {
          githubTools: false,
          githubReadOnly: true,
        },
      },
    }

    const preferences = renderPreferences()

    expect(preferences().githubTools()).toBe(false)
    expect(preferences().githubReadOnly()).toBe(true)
  })
})
