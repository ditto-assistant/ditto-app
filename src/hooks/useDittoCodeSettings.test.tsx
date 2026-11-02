import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDittoCodeSettings } from "./useDittoCodeSettings"

const mocks = vi.hoisted(() => {
  const state = {
    data: undefined as any,
    uid: "user-1",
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
    user: () => ({ uid: mocks.state.uid }),
  }),
}))

vi.mock("./useUser", () => ({
  useUser: () => mocks.userQuery,
  userQueryKey: (uid: string) => ["user", uid],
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
    mocks.state.uid = "user-1"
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
    if (mocks.state.data)
      queryClient.setQueryData(["user", "user-1"], mocks.state.data)
    flush()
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
  it("rolls a failed save back to its origin account after an account switch", async () => {
    mocks.state.isPending = false
    mocks.state.data = {
      preferences: {
        dittoCode: { model: "original", customInstructions: "Original" },
      },
    }
    const settings = renderSettings()
    let reject!: (error: Error) => void
    mocks.updateUserPreferences.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    void settings()
      .save({ customInstructions: "New instructions" })
      .catch(() => {})
    await waitFor(() => expect(mocks.updateUserPreferences).toHaveBeenCalled())
    const other = {
      preferences: {
        dittoCode: { model: "other", customInstructions: "Other account" },
      },
    }
    queryClient.setQueryData(["user", "user-2"], other)
    flush()
    mocks.state.uid = "user-2"
    reject(new Error("Save failed"))
    await waitFor(() =>
      expect(queryClient.getQueryData(["user", "user-1"])).toEqual(
        mocks.state.data
      )
    )
    expect(queryClient.getQueryData(["user", "user-2"])).toEqual(other)
    log.mockRestore()
  })
})
