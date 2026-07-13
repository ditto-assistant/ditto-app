import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { User } from "@/api/getUser"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useModelPreferences } from "./useModelPreferences"

const mocks = vi.hoisted(() => {
  const userQueryState = {
    data: undefined as User | undefined,
    isLoading: true,
    isPending: true,
    isError: false,
    error: null as Error | null,
    throwOnDataRead: false,
  }

  return {
    userQueryState,
    userQuery: {
      get data() {
        if (userQueryState.throwOnDataRead) {
          throw new Error("pending data read")
        }
        return userQueryState.data
      },
      get isLoading() {
        return userQueryState.isLoading
      },
      get isPending() {
        return userQueryState.isPending
      },
      get isError() {
        return userQueryState.isError
      },
      get error() {
        return userQueryState.error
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
    mocks.userQueryState.data = undefined
    mocks.userQueryState.isLoading = true
    mocks.userQueryState.isPending = true
    mocks.userQueryState.isError = false
    mocks.userQueryState.error = null
    mocks.userQueryState.throwOnDataRead = false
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
    expect(preferences().preferences.mainModel).toBe("openai/gpt-5.6-luna")
    expect(preferences().preferences.reasoningEffort).toBe("medium")
    expect(preferences().isLoading).toBe(true)
  })

  it("does not read pending user profile data", () => {
    mocks.userQueryState.throwOnDataRead = true

    const preferences = renderPreferences()

    expect(preferences().preferences).toBe(DEFAULT_PREFERENCES)
    expect(preferences().preferences.mainModel).toBe("openai/gpt-5.6-luna")
    expect(preferences().preferences.reasoningEffort).toBe("medium")
  })

  it("keeps cached profile preferences while the user query refetches", () => {
    mocks.userQueryState.data = makeUser("openrouter/deepseek/deepseek-v3.2")
    mocks.userQueryState.isLoading = true
    mocks.userQueryState.isPending = false

    const preferences = renderPreferences()

    expect(preferences().preferences.mainModel).toBe(
      "openrouter/deepseek/deepseek-v3.2"
    )
    expect(preferences().preferences.memory.shortTermMemoryCount).toBe(7)
    expect(preferences().preferences.reasoningEffort).toBe("medium")
    expect(preferences().isLoading).toBe(false)
  })
})
