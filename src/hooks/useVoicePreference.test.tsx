import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "@/api/getUser"
import { useVoicePreference } from "./useVoicePreference"

const mocks = vi.hoisted(() => ({
  userQuery: {
    data: undefined as User | undefined,
    isLoading: false,
    isError: false,
    error: null as Error | null,
  },
  updateUserPreferences: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

function makeUser(readAloudVoice?: string): User {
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
          "gpt-4o" as User["preferences"]["preferredModels"]["mainModel"],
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
      voice: readAloudVoice ? { readAloudVoice } : undefined,
      reasoningEffort: "medium",
    },
  }
}

describe("useVoicePreference", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    globalThis.localStorage?.clear?.()
    mocks.userQuery.data = undefined
    mocks.userQuery.isLoading = false
    mocks.userQuery.isError = false
    mocks.userQuery.error = null
    mocks.updateUserPreferences.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderVoicePreference() {
    let preference!: ReturnType<typeof useVoicePreference>

    const Harness = () => {
      preference = useVoicePreference()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => preference
  }

  it("hydrates selected voice from profile preferences", async () => {
    mocks.userQuery.data = makeUser("en-US-Chirp3-HD-Kore")

    const preference = renderVoicePreference()

    await waitFor(() => {
      expect(preference().voice()).toBe("en-US-Chirp3-HD-Kore")
    })
  })

  it("patches readAloudVoice when selected voice changes", async () => {
    mocks.userQuery.data = makeUser("en-US-Chirp3-HD-Charon")
    mocks.updateUserPreferences.mockResolvedValue(
      makeUser("en-US-Chirp3-HD-Kore")
    )
    const preference = renderVoicePreference()

    preference().setVoice("en-US-Chirp3-HD-Kore")

    expect(preference().voice()).toBe("en-US-Chirp3-HD-Kore")
    await waitFor(() => {
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        voice: { readAloudVoice: "en-US-Chirp3-HD-Kore" },
      })
    })
    expect(mocks.updateUserPreferences).not.toHaveBeenCalledWith(
      expect.objectContaining({ preferred_read_aloud_voice: expect.anything() })
    )
  })
})
