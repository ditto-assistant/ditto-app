import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { User } from "@/api/getUser"
import { DEFAULT_PREFERENCES } from "@/constants"
import { autoLevelOf, autoModelId, DEFAULT_AUTO_LEVEL } from "@/lib/autoModel"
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
    actor: { uid: "user-1" },
    userQueryState,
    userQuery: {
      get isSuccess() {
        return !userQueryState.isPending && !userQueryState.isError
      },
      get isRefetchError() {
        return userQueryState.isError && !!userQueryState.data
      },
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

const notifyError = vi.hoisted(() => vi.fn())
vi.mock("@/lib/errors", () => ({ notifyError }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.actor,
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
    mocks.actor = { uid: "user-1" }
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

  function renderPreferences(
    autoOnly?: () => boolean,
    kgId?: () => string | undefined
  ) {
    let preferences!: ReturnType<typeof useModelPreferences>

    const Harness = () => {
      preferences = useModelPreferences(kgId, autoOnly)
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => preferences
  }

  it("pins preference transport and cache updates to the actor and workspace captured before switching", async () => {
    const originalActor = mocks.actor
    const incoming = makeUser("incoming-model")
    queryClient.setQueryData(["user", "user-1"], makeUser("original-model"))
    queryClient.setQueryData(["user", "incoming"], incoming)
    mocks.updateUserPreferences.mockResolvedValue(makeUser("updated-model"))
    let kgId = "org-one-space"
    const preferences = renderPreferences(undefined, () => kgId)
    preferences().updatePreferences({ mainModel: "updated-model" as never })
    mocks.actor = { uid: "incoming" }
    kgId = "org-two-space"
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith(
        { preferredModels: { mainModel: "updated-model" } },
        "org-one-space",
        originalActor
      )
    )
    await waitFor(() =>
      expect(
        queryClient.getQueryData<User>(["user", "user-1"])?.preferences
          .preferredModels.mainModel
      ).toBe("updated-model")
    )
    flush()
    expect(queryClient.getQueryData(["user", "incoming"])).toEqual(incoming)
  })
  it("rolls back a refused model and says so (DITTO-5270)", async () => {
    notifyError.mockClear()
    queryClient.setQueryData(["user", "user-1"], makeUser("original-model"))
    const refused = new Error("model requires plan upgrade")
    mocks.updateUserPreferences.mockRejectedValue(refused)
    const preferences = renderPreferences()
    preferences().updatePreferences({ mainModel: "pro-model" as never })
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledExactlyOnceWith(
        refused,
        expect.any(Function),
        expect.objectContaining({
          operation: "Couldn't save your model settings",
        })
      )
    )
    expect(
      queryClient.getQueryData<User>(["user", "user-1"])?.preferences
        .preferredModels.mainModel
    ).toBe("original-model")
  })
  it("uses defaults before the first user profile payload arrives", () => {
    const preferences = renderPreferences()

    flush()
    expect(preferences().preferences.mainModel).toBe(
      DEFAULT_PREFERENCES.mainModel
    )
    flush()
    expect(preferences().preferences.mainModel).toBe("ditto/auto-balanced")
    flush()
    expect(preferences().preferences.reasoningEffort).toBe("")
    flush()
    expect(preferences().isLoading).toBe(true)
  })

  it("does not read pending user profile data", () => {
    mocks.userQueryState.throwOnDataRead = true

    const preferences = renderPreferences()

    flush()
    expect(preferences().preferences).toEqual(DEFAULT_PREFERENCES)
    flush()
    expect(preferences().preferences).not.toBe(DEFAULT_PREFERENCES)
    flush()
    expect(preferences().preferences.mainModel).toBe("ditto/auto-balanced")
    flush()
    expect(preferences().preferences.reasoningEffort).toBe("")
    preferences().preferences.mainModel = "mutated-local-copy"
    flush()
    expect(DEFAULT_PREFERENCES.mainModel).toBe("ditto/auto-balanced")
    flush()
    expect(renderPreferences()().preferences.mainModel).toBe(
      "ditto/auto-balanced"
    )
  })

  it("uses Auto Balanced while the profile is pending under restricted model access", () => {
    mocks.userQueryState.throwOnDataRead = true
    const preferences = renderPreferences(() => true)
    flush()
    expect(preferences().preferences.mainModel).toBe("ditto/auto-balanced")
    flush()
    expect(preferences().preferences.reasoningEffort).toBe("")
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  it("defaults to Auto Balanced when a loaded profile has no saved main model", () => {
    mocks.userQueryState.data = makeUser("   ")
    mocks.userQueryState.isLoading = false
    mocks.userQueryState.isPending = false

    const preferences = renderPreferences()
    flush()
    expect(preferences().preferences.mainModel).toBe("ditto/auto-balanced")
    expect(autoLevelOf(preferences().preferences.mainModel)).toBe("balanced")
  })

  it("preserves an explicit Auto Quick choice without overwriting it with the default", () => {
    mocks.userQueryState.data = makeUser("ditto/auto")
    mocks.userQueryState.isLoading = false
    mocks.userQueryState.isPending = false

    const preferences = renderPreferences()
    flush()
    expect(preferences().preferences.mainModel).toBe("ditto/auto")
    expect(autoLevelOf(preferences().preferences.mainModel)).toBe("quick")
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  it("keeps cached profile preferences while the user query refetches", () => {
    mocks.userQueryState.data = makeUser("openrouter/deepseek/deepseek-v3.2")
    mocks.userQueryState.isLoading = true
    mocks.userQueryState.isPending = false

    const preferences = renderPreferences()

    flush()
    expect(preferences().preferences.mainModel).toBe(
      "openrouter/deepseek/deepseek-v3.2"
    )
    flush()
    expect(preferences().preferences.reasoningEffort).toBe("medium")
    flush()
    expect(preferences().isLoading).toBe(false)
  })
  it("uses the picker default while an Auto-only profile is still pending", () => {
    mocks.userQueryState.throwOnDataRead = true
    const preferences = renderPreferences(() => true)
    flush()
    expect(preferences().preferences.mainModel).toBe(
      autoModelId(DEFAULT_AUTO_LEVEL)
    )
    flush()
    expect(preferences().preferences.reasoningEffort).toBe("")
  })
  it("projects stored manual preferences to Auto only for the scoped flexible license", () => {
    mocks.userQueryState.data = makeUser("openrouter/deepseek/deepseek-v3.2")
    mocks.userQueryState.isLoading = false
    mocks.userQueryState.isPending = false
    const preferences = renderPreferences(() => true)
    flush()
    expect(preferences().preferences.mainModel).toBe(
      autoModelId(DEFAULT_AUTO_LEVEL)
    )
    flush()
    expect(autoLevelOf(preferences().preferences.mainModel)).toBe(
      DEFAULT_AUTO_LEVEL
    )
    flush()
    expect(preferences().preferences.reasoningEffort).toBe("")
    flush()
    expect(
      mocks.userQueryState.data.preferences.preferredModels.mainModel
    ).toBe("openrouter/deepseek/deepseek-v3.2")
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })
  it("retains an explicit Auto level under an Auto-only license", () => {
    mocks.userQueryState.data = makeUser("ditto/auto-thorough")
    mocks.userQueryState.isLoading = false
    mocks.userQueryState.isPending = false
    flush()
    expect(renderPreferences(() => true)().preferences.mainModel).toBe(
      "ditto/auto-thorough"
    )
  })
})
