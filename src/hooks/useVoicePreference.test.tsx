import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "@/api/getUser"
import { useVoicePreference } from "./useVoicePreference"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "user-1" } as { uid: string } | null,
  userQuery: {
    isSuccess: true,
    data: undefined as User | undefined,
    isLoading: false,
    isError: false,
    error: null as Error | null,
  },
  updateUserPreferences: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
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
        githubTools: false,
        githubReadOnly: false,
      },
      voice: readAloudVoice ? { readAloudVoice } : undefined,
      reasoningEffort: "medium",
    },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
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
    mocks.authUser = { uid: "user-1" }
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
      flush()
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
    flush()

    flush()
    expect(preference().voice()).toBe("en-US-Chirp3-HD-Kore")
    await waitFor(() => {
      flush()
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        voice: { readAloudVoice: "en-US-Chirp3-HD-Kore" },
      })
    })
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalledWith(
      expect.objectContaining({ preferred_read_aloud_voice: expect.anything() })
    )
  })

  it("ignores stale save responses when voice changes rapidly", async () => {
    const firstSave = deferred<User>()
    const secondSave = deferred<User>()
    mocks.updateUserPreferences
      .mockReturnValueOnce(firstSave.promise)
      .mockReturnValueOnce(secondSave.promise)
    queryClient.setQueryData(
      ["user", "user-1"],
      makeUser("en-US-Chirp3-HD-Charon")
    )
    mocks.userQuery.data = makeUser("en-US-Chirp3-HD-Charon")
    const preference = renderVoicePreference()

    preference().setVoice("en-US-Chirp3-HD-Kore")
    flush()
    preference().setVoice("en-US-Chirp3-HD-Puck")
    flush()

    flush()
    expect(preference().voice()).toBe("en-US-Chirp3-HD-Puck")
    await waitFor(() => {
      flush()
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
    })

    firstSave.resolve(makeUser("en-US-Chirp3-HD-Kore"))

    await waitFor(() => {
      flush()
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(2)
    })
    flush()
    expect(
      queryClient.getQueryData<User>(["user", "user-1"])?.preferences.voice
        ?.readAloudVoice
    ).toBe("en-US-Chirp3-HD-Puck")
    flush()
    expect(preference().voice()).toBe("en-US-Chirp3-HD-Puck")

    secondSave.resolve(makeUser("en-US-Chirp3-HD-Puck"))

    await waitFor(() => {
      flush()
      expect(preference().isPending()).toBe(false)
    })
    flush()
    expect(
      queryClient.getQueryData<User>(["user", "user-1"])?.preferences.voice
        ?.readAloudVoice
    ).toBe("en-US-Chirp3-HD-Puck")
  })

  it("writes mutation results to the user captured when the save started", async () => {
    const save = deferred<User>()
    mocks.updateUserPreferences.mockReturnValue(save.promise)
    queryClient.setQueryData(
      ["user", "user-1"],
      makeUser("en-US-Chirp3-HD-Charon")
    )
    queryClient.setQueryData(
      ["user", "user-2"],
      makeUser("en-US-Chirp3-HD-Puck")
    )
    mocks.userQuery.data = makeUser("en-US-Chirp3-HD-Charon")
    const preference = renderVoicePreference()

    preference().setVoice("en-US-Chirp3-HD-Kore")
    flush()
    mocks.authUser = { uid: "user-2" }
    save.resolve(makeUser("en-US-Chirp3-HD-Kore"))

    await waitFor(() => {
      flush()
      expect(preference().isPending()).toBe(false)
    })
    flush()
    expect(
      queryClient.getQueryData<User>(["user", "user-1"])?.preferences.voice
        ?.readAloudVoice
    ).toBe("en-US-Chirp3-HD-Kore")
    flush()
    expect(
      queryClient.getQueryData<User>(["user", "user-2"])?.preferences.voice
        ?.readAloudVoice
    ).toBe("en-US-Chirp3-HD-Puck")
  })
})
