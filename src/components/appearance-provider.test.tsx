import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/solid-query"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import type { User } from "@/api/getUser"
import {
  AppearanceProvider,
  useAppearance,
} from "@/components/appearance-provider"
import {
  APPEARANCE_META_STORAGE_KEY,
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
} from "@/lib/appearance"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "user-1" } as { uid: string } | null,
  userQuery: undefined as
    | {
        readonly data: User | undefined
        readonly isLoading: boolean
        readonly isPending: boolean
        readonly isSuccess: boolean
        readonly isRefetchError: boolean
        readonly status: "success"
      }
    | undefined,
  updateUserPreferences: vi.fn(),
  syncNativeSystemBars: vi.fn(() => Promise.resolve()),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
  }),
}))

vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock("@/hooks/useUser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useUser")>()),
  useUser: () => mocks.userQuery,
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

vi.mock("@/lib/systemBars", () => ({
  syncNativeSystemBars: mocks.syncNativeSystemBars,
}))

function makeUser(
  appearance?: User["preferences"]["appearance"],
  appearanceUpdatedAt?: Date
): User {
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
      appearance,
      appearanceUpdatedAt,
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
        githubTools: false,
        githubReadOnly: false,
      },
      reasoningEffort: "medium",
    },
  }
}

function renderAppearanceProvider(initialUser: User) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const [userData, setUserData] = createSignal<User | undefined>(initialUser)
  mocks.userQuery = {
    get data() {
      return userData()
    },
    get isSuccess() {
      return true
    },
    get isRefetchError() {
      return false
    },
    get isLoading() {
      return false
    },
    get isPending() {
      return false
    },
    get status() {
      return "success" as const
    },
  }

  let enter!: ReturnType<typeof useEnterKeyBehavior>
  let appearance!: ReturnType<typeof useAppearance>
  const Harness = (): JSX.Element => {
    appearance = useAppearance()
    enter = useEnterKeyBehavior()
    return null
  }

  render(() => (
    <QueryClientProvider client={queryClient}>
      <AppearanceProvider>
        <Harness />
      </AppearanceProvider>
    </QueryClientProvider>
  ))

  return {
    appearance: () => appearance,
    enter: () => enter,
    setUserData,
    queryClient,
  }
}

describe("AppearanceProvider", () => {
  beforeEach(() => {
    localStorage.clear()
    mocks.authUser = { uid: "user-1" }
    mocks.updateUserPreferences.mockReset()
    mocks.syncNativeSystemBars.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("applies newer server appearance over the first-paint cache", async () => {
    const remoteUpdatedAt = new Date("2026-06-24T12:00:00.000Z")
    localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE, theme: "dark" })
    )
    localStorage.setItem(
      APPEARANCE_META_STORAGE_KEY,
      JSON.stringify({ serverUpdatedAt: "2026-06-24T11:00:00.000Z" })
    )

    const provider = renderAppearanceProvider(
      makeUser(
        {
          theme: "retired-theme" as never,
          fontFamily: "serif",
        },
        remoteUpdatedAt
      )
    )

    await waitFor(() => {
      expect(provider.appearance().appearance().theme).toBe("system")
      expect(provider.appearance().appearance().fontFamily).toBe("system")
    })

    expect(
      JSON.parse(localStorage.getItem(APPEARANCE_META_STORAGE_KEY) || "{}")
    ).toEqual({
      serverUpdatedAt: remoteUpdatedAt.toISOString(),
      pendingLocal: false,
    })
  })

  it("merges consecutive appearance patches before the reactive flush", () => {
    const provider = renderAppearanceProvider(makeUser({ theme: "dark" }))
    provider.appearance().setAppearance({ theme: "tide-dark" })
    provider.appearance().setAppearance({ density: "compact" })
    flush()
    expect(provider.appearance().appearance().theme).toBe("tide-dark")
    expect(provider.appearance().appearance().density).toBe("compact")
  })

  it("keeps native system bars aligned with the effective appearance", async () => {
    localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE, theme: "dark" })
    )

    renderAppearanceProvider(makeUser({ theme: "dark" }))

    await waitFor(() => {
      expect(mocks.syncNativeSystemBars).toHaveBeenCalledWith("dark", "#08090c")
    })
  })

  it.each(["appearance", "Enter"])(
    "merges independent preference saves when the %s response arrives late",
    async (late) => {
      vi.useFakeTimers()
      const provider = renderAppearanceProvider(makeUser({ theme: "system" }))
      const key = ["user", "user-1"]
      const cache = provider.queryClient
      const themeSave = Promise.withResolvers<User>()
      const enterSave = Promise.withResolvers<User>()
      mocks.updateUserPreferences.mockImplementation((patch) =>
        patch.appearance ? themeSave.promise : enterSave.promise
      )
      const savedAt = new Date("2026-06-24T12:01:00.000Z")
      const dark = makeUser({ theme: "dark" }, savedAt)
      dark.preferences.theme = "dark"
      dark.preferences.enterKeyBehavior = "send"
      const newline = makeUser({ theme: "system" })
      newline.preferences.enterKeyBehavior = "newline"
      provider.appearance().setAppearance({ theme: "dark" })
      await vi.advanceTimersByTimeAsync(401)
      const saveEnter = provider.enter().setEnterKeyBehavior("newline")
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(2)
      if (late === "appearance") enterSave.resolve(newline)
      else themeSave.resolve(dark)
      await vi.advanceTimersByTimeAsync(0)
      cache.setQueryData<User>(key, (current) => ({
        ...current!,
        firstName: "Grace",
      }))
      if (late === "appearance") themeSave.resolve(dark)
      else enterSave.resolve(newline)
      await vi.advanceTimersByTimeAsync(0)
      expect(await saveEnter).toBe(true)
      expect(cache.getQueryData<User>(key)).toMatchObject({
        firstName: "Grace",
        preferences: {
          theme: "dark",
          appearance: { theme: "dark" },
          appearanceUpdatedAt: savedAt,
          enterKeyBehavior: "newline",
        },
      })
    }
  )

  it.each(["stale success", "stale failure", "duplicate failure"])(
    "keeps the latest synced appearance after a %s",
    async (outcome) => {
      vi.useFakeTimers()
      const first = Promise.withResolvers<User>()
      const theme = outcome === "duplicate failure" ? "dark" : "light"
      const savedAt = new Date("2026-06-24T12:01:00.000Z")
      mocks.updateUserPreferences
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(makeUser({ theme }, savedAt))
      const provider = renderAppearanceProvider(makeUser({ theme: "system" }))
      const cachedTheme = () =>
        provider.queryClient.getQueryData<User>(["user", "user-1"])?.preferences
          .appearance?.theme
      provider.appearance().setAppearance({ theme: "dark" })
      await vi.advanceTimersByTimeAsync(401)
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
      if (outcome === "duplicate failure")
        window.dispatchEvent(new Event("focus"))
      else provider.appearance().setAppearance({ theme: "light" })
      await vi.advanceTimersByTimeAsync(401)
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(2)
      expect(cachedTheme()).toBe(theme)

      if (outcome === "stale success")
        first.resolve(makeUser({ theme: "dark" }))
      else first.reject(new Error("offline"))
      await vi.advanceTimersByTimeAsync(0)
      expect(provider.queryClient.isMutating()).toBe(0)
      expect(cachedTheme()).toBe(theme)
      expect(
        JSON.parse(localStorage.getItem(APPEARANCE_META_STORAGE_KEY) || "{}")
      ).toEqual({ serverUpdatedAt: savedAt.toISOString(), pendingLocal: false })
    }
  )

  it("does not overwrite a pending local appearance with an older refetch", async () => {
    vi.useFakeTimers()
    const oldServerTime = new Date("2026-06-24T12:00:00.000Z")
    const savedServerTime = new Date("2026-06-24T12:01:00.000Z")
    const provider = renderAppearanceProvider(
      makeUser({ theme: "dark" }, oldServerTime)
    )
    mocks.updateUserPreferences.mockResolvedValue(
      makeUser(
        {
          ...DEFAULT_APPEARANCE,
          theme: "tide-dark",
          fontFamily: "mono",
        },
        savedServerTime
      )
    )

    provider.appearance().setAppearance({
      theme: "tide-dark",
      fontFamily: "mono",
    })
    provider.setUserData(makeUser({ theme: "light" }, oldServerTime))

    flush()
    expect(provider.appearance().appearance().theme).toBe("tide-dark")
    expect(
      JSON.parse(localStorage.getItem(APPEARANCE_META_STORAGE_KEY) || "{}")
        .pendingLocal
    ).toBe(true)

    await vi.advanceTimersByTimeAsync(401)

    await waitFor(() => {
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
    })
    const patch = mocks.updateUserPreferences.mock.calls[0][0]
    expect(patch.appearance.theme).toBe("tide-dark")
    expect(patch.appearance.fontFamily).toBe("system")
    expect(patch.appearance.userChat).toEqual(DEFAULT_APPEARANCE.userChat)

    await waitFor(() => {
      expect(
        JSON.parse(localStorage.getItem(APPEARANCE_META_STORAGE_KEY) || "{}")
      ).toEqual({
        serverUpdatedAt: savedServerTime.toISOString(),
        pendingLocal: false,
      })
    })
  })

  it.each([
    ["visibilitychange", "focus"],
    ["focus", "visibilitychange"],
  ])(
    "asks for the profile once per return (%s, then %s)",
    async (first, second) => {
      vi.useFakeTimers()
      const user = makeUser({ theme: "dark" })
      const provider = renderAppearanceProvider(user)
      const fetchProfile = vi.fn(
        async ({ signal }: { signal: AbortSignal }) => {
          await new Promise((resolve) => setTimeout(resolve, 100))
          signal.throwIfAborted()
          return user
        }
      )
      const observer = new QueryObserver(provider.queryClient, {
        queryKey: ["user", "user-1"],
        queryFn: fetchProfile,
        initialData: user,
        staleTime: Infinity,
      })
      const unsubscribe = observer.subscribe(() => {})
      const comeBack = async () => {
        for (const type of [first, second]) {
          const target = type === "focus" ? window : document
          target.dispatchEvent(new Event(type))
          await vi.advanceTimersByTimeAsync(10)
        }
        await vi.advanceTimersByTimeAsync(2_000)
      }

      await comeBack()
      expect(fetchProfile).toHaveBeenCalledTimes(1)
      await comeBack()
      expect(fetchProfile).toHaveBeenCalledTimes(2)
      unsubscribe()
    }
  )
})
