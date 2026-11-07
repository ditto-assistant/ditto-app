import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "@/api/getUser"
import { useRealtimeModelPreference } from "./useRealtimeModelPreference"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "user-1" } as { uid: string } | null,
  userQuery: {
    isSuccess: true,
    data: undefined as User | undefined,
    isPending: false,
  },
  updateUserPreferences: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.authUser }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

function makeUser(realtimeModel: "fast" | "smart"): User {
  return {
    balance: 0,
    email: "ada@example.com",
    firstName: "Ada",
    lastName: "Lovelace",
    username: "ada",
    handle: "ada",
    profileDescription: "",
    profileLinks: [],
    subscriptionStatus: "free",
    cancelAtPeriodEnd: false,
    planTier: 0,
    testBalance: 0,
    testSubscriptionStatus: "none",
    testPlanTier: 0,
    billingProvider: "none",
    preferences: {
      preferredModels: {
        mainModel:
          "gpt-4o" as User["preferences"]["preferredModels"]["mainModel"],
        programmerModel:
          "gpt-4o" as User["preferences"]["preferredModels"]["programmerModel"],
        imageModel:
          "gpt-image-2" as User["preferences"]["preferredModels"]["imageModel"],
        imageModelSize: "1024x1024",
      },
      theme: "system",
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      },
      voice: { realtimeModel },
      reasoningEffort: "medium",
    },
  }
}

describe("useRealtimeModelPreference", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.authUser = { uid: "user-1" }
    mocks.userQuery.data = undefined
    mocks.userQuery.isPending = false
    mocks.updateUserPreferences.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderPreference() {
    let preference!: ReturnType<typeof useRealtimeModelPreference>
    const Harness = () => {
      preference = useRealtimeModelPreference()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return () => preference
  }

  it("hydrates the saved model tier", async () => {
    mocks.userQuery.data = makeUser("fast")
    const preference = renderPreference()

    await waitFor(() => expect(preference().model()).toBe("fast"))
  })

  it("optimistically selects and saves a model tier", async () => {
    mocks.userQuery.data = makeUser("fast")
    queryClient.setQueryData(["user", "user-1"], makeUser("fast"))
    mocks.updateUserPreferences.mockResolvedValue(makeUser("smart"))
    const preference = renderPreference()

    await waitFor(() => expect(preference().model()).toBe("fast"))
    preference().setModel("smart")
    flush()

    await waitFor(() => {
      flush()
      expect(preference().model()).toBe("smart")
      flush()
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        voice: { realtimeModel: "smart" },
      })
    })
  })
})
