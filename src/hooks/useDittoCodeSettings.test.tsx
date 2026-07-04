import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDittoCodeSettings } from "./useDittoCodeSettings"

const mocks = vi.hoisted(() => {
  const state = {
    data: undefined as any,
    isLoading: true,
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
        return state.isLoading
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

vi.mock("./useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

describe("useDittoCodeSettings", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.state.data = undefined
    mocks.state.isLoading = true
    mocks.state.isPending = true
    mocks.state.throwOnDataRead = false
    mocks.updateUserPreferences.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderSettings() {
    let settings!: ReturnType<typeof useDittoCodeSettings>

    const Harness = () => {
      settings = useDittoCodeSettings()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => settings
  }

  it("returns empty settings without reading pending user data", () => {
    mocks.state.throwOnDataRead = true

    const settings = renderSettings()

    expect(settings().model).toBe("")
    expect(settings().customInstructions).toBe("")
    expect(settings().isLoading).toBe(true)
  })

  it("reads Ditto Code settings once the user query has resolved", () => {
    mocks.state.isLoading = false
    mocks.state.isPending = false
    mocks.state.data = {
      preferences: {
        dittoCode: {
          model: "anthropic/claude-sonnet-4.5",
          customInstructions: "Prefer small diffs.",
        },
      },
    }

    const settings = renderSettings()

    expect(settings().model).toBe("anthropic/claude-sonnet-4.5")
    expect(settings().customInstructions).toBe("Prefer small diffs.")
    expect(settings().isLoading).toBe(false)
  })
})
