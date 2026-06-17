import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { User } from "@/api/getUser"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useModelPreferences } from "./useModelPreferences"

const mocks = vi.hoisted(() => ({
  userQuery: {
    data: undefined as User | undefined,
    isLoading: true,
    isPending: true,
    isError: false,
    error: null as Error | null,
  },
  stableUser: undefined as User | undefined,
  updateUserPreferences: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("./useUser", () => ({
  useStableUserData: () => ({
    query: mocks.userQuery,
    user: () => mocks.stableUser,
  }),
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

function makeUser(mainModel: string): User {
  return {
    balance: 0,
    email: "ada@example.com",
    firstName: "Ada",
    lastName: "Lovelace",
    username: "ada",
    handle: "ada",
    subscriptionStatus: "free",
    cancelAtPeriodEnd: false,
    planTier: 0,
    preferences: {
      preferredModels: {
        mainModel:
          mainModel as User["preferences"]["preferredModels"]["mainModel"],
        programmerModel:
          "claude-sonnet-4-20250514" as User["preferences"]["preferredModels"]["programmerModel"],
        imageModel:
          "google/gemini-3.1-flash-image" as User["preferences"]["preferredModels"]["imageModel"],
        imageModelSize: "1024x1024",
      },
      theme: "system",
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      },
      memory: {
        shortTermMemoryCount: 7,
      },
      reasoningEffort: "medium",
    },
  }
}

describe("useModelPreferences", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    Object.defineProperty(mocks.userQuery, "data", {
      configurable: true,
      writable: true,
      value: undefined,
    })
    mocks.userQuery.isLoading = true
    mocks.userQuery.isPending = true
    mocks.userQuery.isError = false
    mocks.userQuery.error = null
    mocks.stableUser = undefined
    mocks.updateUserPreferences.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderPreferences() {
    let preferences!: ReturnType<typeof useModelPreferences>

    const Harness = () => {
      preferences = useModelPreferences()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => preferences
  }

  it("uses defaults before the first user profile payload arrives", () => {
    const preferences = renderPreferences()

    expect(preferences().preferences.mainModel).toBe(
      DEFAULT_PREFERENCES.mainModel
    )
    expect(preferences().isLoading).toBe(true)
  })

  it("keeps cached profile preferences while the user query refetches", () => {
    mocks.stableUser = makeUser("openrouter/deepseek/deepseek-v3.2")
    mocks.userQuery.isLoading = true
    mocks.userQuery.isPending = true

    const preferences = renderPreferences()

    expect(preferences().preferences.mainModel).toBe(
      "openrouter/deepseek/deepseek-v3.2"
    )
    expect(preferences().preferences.memory.shortTermMemoryCount).toBe(7)
    expect(preferences().preferences.reasoningEffort).toBe("medium")
    expect(preferences().isLoading).toBe(false)
  })

  it("does not read raw query data while the user query is pending", () => {
    mocks.stableUser = makeUser("openrouter/deepseek/deepseek-v3.2")
    mocks.userQuery.isLoading = false
    mocks.userQuery.isPending = true
    Object.defineProperty(mocks.userQuery, "data", {
      configurable: true,
      get() {
        throw new Error("pending query data was read")
      },
    })

    const preferences = renderPreferences()

    expect(preferences().preferences.mainModel).toBe(
      "openrouter/deepseek/deepseek-v3.2"
    )
    expect(preferences().isLoading).toBe(false)
  })
})
