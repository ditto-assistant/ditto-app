import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAppsPreferences, User } from "@/api/getUser"
import {
  chatAppOrder,
  chatAppsPrefsStorageKey,
  hideChatApp,
  isChatAppHidden,
  messagingAppKey,
  reorderChatApps,
  resetChatAppsPrefsForTests,
} from "@/components/shell/chatAppsPrefs"
import { useChatAppsPrefsSync } from "./useChatAppsPrefsSync"

const mocks = vi.hoisted(() => ({
  updateUserPreferences: vi.fn(),
}))

const [authUser, setAuthUser] = createSignal<{ uid: string } | null>({
  uid: "user-1",
})
const [remoteProfile, setRemoteProfile] = createSignal<User | undefined>(
  undefined
)
const [profilePending, setProfilePending] = createSignal(false)
const [profileUpdatedAt, setProfileUpdatedAt] = createSignal(1)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: authUser }),
}))

vi.mock("@/hooks/useUser", () => ({
  USER_QUERY_BASE_KEY: "user",
  userQueryKey: (userId: string | undefined) => ["user", userId] as const,
  useUser: () => ({
    get isPending() {
      return profilePending()
    },
    get isSuccess() {
      return !profilePending() && remoteProfile() !== undefined
    },
    get isRefetchError() {
      return false
    },
    get data() {
      return remoteProfile()
    },
    get dataUpdatedAt() {
      return remoteProfile() ? profileUpdatedAt() : 0
    },
    get status() {
      return profilePending() ? "pending" : "success"
    },
    get fetchStatus() {
      return "idle"
    },
  }),
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: (...args: unknown[]) =>
    mocks.updateUserPreferences(...args),
}))

function makeProfile(chatApps?: ChatAppsPreferences): User {
  return {
    balance: 100,
    email: "test@example.com",
    username: "tester",
    handle: "tester",
    profileDescription: "",
    profileLinks: [],
    subscriptionStatus: "active",
    cancelAtPeriodEnd: false,
    planTier: 1,
    testBalance: 0,
    testSubscriptionStatus: "none",
    testPlanTier: 0,
    billingProvider: "none",
    preferences: {
      preferredModels: {
        mainModel:
          "ditto/auto-balanced" as User["preferences"]["preferredModels"]["mainModel"],
        programmerModel:
          "test" as User["preferences"]["preferredModels"]["programmerModel"],
        imageModel:
          "test" as User["preferences"]["preferredModels"]["imageModel"],
        imageModelSize: "1024x1024",
      },
      theme: "dark",
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      },
      reasoningEffort: "",
      ...(chatApps ? { chatApps } : {}),
    },
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve()
  }
  await vi.advanceTimersByTimeAsync(0)
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve()
  }
  flush()
}

function Harness() {
  useChatAppsPrefsSync()
  return <div />
}

describe("useChatAppsPrefsSync", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    resetChatAppsPrefsForTests()
    setAuthUser({ uid: "user-1" })
    setProfilePending(false)
    setRemoteProfile(undefined)
    setProfileUpdatedAt(1)
    mocks.updateUserPreferences.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    resetChatAppsPrefsForTests()
    localStorage.removeItem(chatAppsPrefsStorageKey("user-1"))
    localStorage.removeItem(chatAppsPrefsStorageKey("user-2"))
  })

  it("hydrates per-user app order and hidden apps from the synced user profile", () => {
    const queryClient = new QueryClient()
    setRemoteProfile(
      makeProfile({
        order: ["agent:ai-claude", "provider:slack", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()

    expect(chatAppOrder()).toEqual([
      "agent:ai-claude",
      "provider:slack",
      "provider:telegram",
    ])
    expect(isChatAppHidden("provider:discord")).toBe(true)

    const persisted = JSON.parse(
      localStorage.getItem(chatAppsPrefsStorageKey("user-1")) ?? "{}"
    )
    expect(persisted.order).toEqual([
      "agent:ai-claude",
      "provider:slack",
      "provider:telegram",
    ])
    expect(persisted.hiddenApps).toEqual(["provider:discord"])
  })

  it("pushes local reorders and hide actions to updateUserPreferences and ignores stale refetches while pending", async () => {
    const queryClient = new QueryClient()
    const user1 = { uid: "user-1" }
    setAuthUser(user1)
    let resolvePatch: ((user: User) => void) | undefined
    mocks.updateUserPreferences.mockImplementation(
      () =>
        new Promise<User>((resolve) => {
          resolvePatch = resolve
        })
    )

    setRemoteProfile(
      makeProfile({
        order: ["provider:telegram", "provider:slack"],
        hiddenApps: [],
      })
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()

    reorderChatApps(
      [messagingAppKey("telegram"), messagingAppKey("slack")],
      messagingAppKey("slack"),
      messagingAppKey("telegram")
    )
    hideChatApp(messagingAppKey("discord"))

    // A stale profile refetch arriving while local edit is debouncing/in-flight
    // must not snap tiles back.
    setProfileUpdatedAt(2)
    setRemoteProfile(
      makeProfile({
        order: ["provider:telegram", "provider:slack"],
        hiddenApps: [],
      })
    )
    flush()
    expect(chatAppOrder()).toEqual(["provider:slack", "provider:telegram"])
    expect(isChatAppHidden("provider:discord")).toBe(true)

    await vi.advanceTimersByTimeAsync(300)
    await flushMicrotasks()
    expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
    expect(mocks.updateUserPreferences).toHaveBeenCalledWith(
      {
        chatApps: {
          order: ["provider:slack", "provider:telegram"],
          hiddenApps: ["provider:discord"],
        },
      },
      undefined,
      user1
    )

    resolvePatch?.(
      makeProfile({
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })
    )
    await flushMicrotasks()
  })

  it("cancels and invalidates pre-PATCH profile fetches so late stale responses cannot revert saved preferences", async () => {
    const queryClient = new QueryClient()
    const cancelSpy = vi.spyOn(queryClient, "cancelQueries")
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")

    const staleProfile = makeProfile({
      order: ["provider:telegram", "provider:slack"],
      hiddenApps: [],
    })
    const updatedProfile = makeProfile({
      order: ["provider:slack", "provider:telegram"],
      hiddenApps: [],
    })

    let resolvePrePatchFetch: ((user: User) => void) | undefined
    const prePatchFetchPromise = queryClient
      .fetchQuery({
        queryKey: ["user", "user-1"],
        queryFn: () =>
          new Promise<User>((resolve) => {
            resolvePrePatchFetch = resolve
          }),
      })
      .catch(() => undefined)

    mocks.updateUserPreferences.mockResolvedValueOnce(updatedProfile)
    setRemoteProfile(staleProfile)

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()

    reorderChatApps(
      [messagingAppKey("telegram"), messagingAppKey("slack")],
      messagingAppKey("slack"),
      messagingAppKey("telegram")
    )

    await vi.advanceTimersByTimeAsync(300)
    await flushMicrotasks()

    // Now the pre-PATCH profile fetch finally resolves with stale data.
    resolvePrePatchFetch?.(staleProfile)
    await prePatchFetchPromise
    await flushMicrotasks()

    expect(cancelSpy).toHaveBeenCalledWith({
      queryKey: ["user", "user-1"],
    })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["user", "user-1"],
    })
    expect(
      queryClient.getQueryData<User>(["user", "user-1"])?.preferences.chatApps
    ).toEqual({
      order: ["provider:slack", "provider:telegram"],
      hiddenApps: [],
    })
    expect(chatAppOrder()).toEqual(["provider:slack", "provider:telegram"])
  })

  it("flushes debounced edits to the original account on account switch without overwriting the new account", async () => {
    const queryClient = new QueryClient()
    const user1 = { uid: "user-1" }
    const user2 = { uid: "user-2" }
    setAuthUser(user1)

    let resolveUser1Patch: ((user: User) => void) | undefined
    mocks.updateUserPreferences.mockImplementation(
      () =>
        new Promise<User>((resolve) => {
          resolveUser1Patch = resolve
        })
    )

    setRemoteProfile(
      makeProfile({
        order: ["provider:telegram", "provider:slack"],
        hiddenApps: [],
      })
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()

    // Make a local edit on user-1 and switch to user-2 before the 250 ms debounce fires.
    reorderChatApps(
      [messagingAppKey("telegram"), messagingAppKey("slack")],
      messagingAppKey("slack"),
      messagingAppKey("telegram")
    )

    setAuthUser(user2)
    setProfileUpdatedAt(2)
    setRemoteProfile(
      makeProfile({
        order: ["agent:ai-codex", "provider:discord"],
        hiddenApps: ["provider:slack"],
      })
    )
    flush()
    await flushMicrotasks()

    // Original account's edit was flushed explicitly with user-1's principal.
    expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
    expect(mocks.updateUserPreferences).toHaveBeenCalledWith(
      {
        chatApps: {
          order: ["provider:slack", "provider:telegram"],
          hiddenApps: [],
        },
      },
      undefined,
      user1
    )

    // New account immediately reflects user-2's preferences, not user-1's.
    expect(chatAppOrder()).toEqual(["agent:ai-codex", "provider:discord"])
    expect(isChatAppHidden("provider:slack")).toBe(true)

    // Resolving user-1's in-flight PATCH updates user-1's cache without touching user-2.
    resolveUser1Patch?.(
      makeProfile({
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: [],
      })
    )
    await flushMicrotasks()

    expect(
      queryClient.getQueryData<User>(["user", "user-1"])?.preferences.chatApps
    ).toEqual({
      order: ["provider:slack", "provider:telegram"],
      hiddenApps: [],
    })
    expect(chatAppOrder()).toEqual(["agent:ai-codex", "provider:discord"])
    expect(isChatAppHidden("provider:slack")).toBe(true)
  })

  it("retains local edits across a failed PATCH and stale profile refetch, then retries and reconciles", async () => {
    const queryClient = new QueryClient()
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const user1 = { uid: "user-1" }
      setAuthUser(user1)

      const staleProfile = makeProfile({
        order: ["provider:telegram", "provider:slack"],
        hiddenApps: [],
      })
      const syncedProfile = makeProfile({
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })

      mocks.updateUserPreferences
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(syncedProfile)

      setRemoteProfile(staleProfile)

      render(() => (
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>
      ))
      flush()

      reorderChatApps(
        [messagingAppKey("telegram"), messagingAppKey("slack")],
        messagingAppKey("slack"),
        messagingAppKey("telegram")
      )
      hideChatApp(messagingAppKey("discord"))

      // First PATCH attempt fails.
      await vi.advanceTimersByTimeAsync(300)
      await flushMicrotasks()
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
      expect(chatAppOrder()).toEqual(["provider:slack", "provider:telegram"])
      expect(isChatAppHidden("provider:discord")).toBe(true)

      // A stale profile refetch arrives after the failed PATCH: it must NOT
      // overwrite the unsynced local state, and should retry syncing.
      setProfileUpdatedAt(2)
      setRemoteProfile(
        makeProfile({
          order: ["provider:telegram", "provider:slack"],
          hiddenApps: [],
        })
      )
      flush()
      await flushMicrotasks()

      expect(chatAppOrder()).toEqual(["provider:slack", "provider:telegram"])
      expect(isChatAppHidden("provider:discord")).toBe(true)
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(2)
      expect(mocks.updateUserPreferences).toHaveBeenLastCalledWith(
        {
          chatApps: {
            order: ["provider:slack", "provider:telegram"],
            hiddenApps: ["provider:discord"],
          },
        },
        undefined,
        user1
      )

      // Once the retry succeeds, subsequent remote updates from another device hydrate normally.
      setProfileUpdatedAt(3)
      setRemoteProfile(
        makeProfile({
          order: ["agent:ai-claude", "provider:slack"],
          hiddenApps: [],
        })
      )
      flush()
      expect(chatAppOrder()).toEqual(["agent:ai-claude", "provider:slack"])
      expect(isChatAppHidden("provider:discord")).toBe(false)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("preserves and retries a previous account's failed switch-flushed PATCH when switching back", async () => {
    const queryClient = new QueryClient()
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const user1 = { uid: "user-1" }
      const user2 = { uid: "user-2" }
      setAuthUser(user1)

      const user1StaleProfile = makeProfile({
        order: ["provider:telegram", "provider:slack"],
        hiddenApps: [],
      })
      const user1SyncedProfile = makeProfile({
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })
      const user2Profile = makeProfile({
        order: ["agent:ai-codex", "provider:discord"],
        hiddenApps: [],
      })

      mocks.updateUserPreferences
        .mockRejectedValueOnce(new Error("offline during switch"))
        .mockResolvedValueOnce(user1SyncedProfile)

      setRemoteProfile(user1StaleProfile)

      render(() => (
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>
      ))
      flush()

      // Edit on user-1 and switch to user-2 before debounce fires; user-1's flushed PATCH fails.
      reorderChatApps(
        [messagingAppKey("telegram"), messagingAppKey("slack")],
        messagingAppKey("slack"),
        messagingAppKey("telegram")
      )
      hideChatApp(messagingAppKey("discord"))

      setAuthUser(user2)
      setProfileUpdatedAt(2)
      setRemoteProfile(user2Profile)
      flush()
      await flushMicrotasks()

      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
      expect(chatAppOrder()).toEqual(["agent:ai-codex", "provider:discord"])
      expect(isChatAppHidden("provider:discord")).toBe(false)

      // Switch back to user-1 while user-1's stale profile is returned: local
      // edits must NOT be overwritten and the failed PATCH must retry.
      setAuthUser(user1)
      setProfileUpdatedAt(3)
      setRemoteProfile(user1StaleProfile)
      flush()
      await flushMicrotasks()

      expect(chatAppOrder()).toEqual(["provider:slack", "provider:telegram"])
      expect(isChatAppHidden("provider:discord")).toBe(true)
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(2)
      expect(mocks.updateUserPreferences).toHaveBeenLastCalledWith(
        {
          chatApps: {
            order: ["provider:slack", "provider:telegram"],
            hiddenApps: ["provider:discord"],
          },
        },
        undefined,
        user1
      )

      // After retry succeeds, subsequent remote updates hydrate normally.
      setProfileUpdatedAt(4)
      setRemoteProfile(
        makeProfile({
          order: ["agent:ai-claude", "provider:slack"],
          hiddenApps: [],
        })
      )
      flush()
      expect(chatAppOrder()).toEqual(["agent:ai-claude", "provider:slack"])
      expect(isChatAppHidden("provider:discord")).toBe(false)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("flushes account-scoped preferences on account switch even while the new profile query is pending or without a QueryClient", async () => {
    localStorage.setItem(
      chatAppsPrefsStorageKey("user-2"),
      JSON.stringify({
        order: ["agent:ai-codex", "provider:slack"],
        hiddenApps: ["provider:telegram"],
      })
    )

    const queryClient = new QueryClient()
    setRemoteProfile(
      makeProfile({
        order: ["provider:telegram", "provider:discord"],
        hiddenApps: ["provider:slack"],
      })
    )

    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()
    expect(chatAppOrder()).toEqual(["provider:telegram", "provider:discord"])
    expect(isChatAppHidden("provider:slack")).toBe(true)

    // Switch to user-2 while its profile query is still pending (early return path).
    setProfilePending(true)
    setAuthUser({ uid: "user-2" })
    flush()
    await flushMicrotasks()

    expect(chatAppOrder()).toEqual(["agent:ai-codex", "provider:slack"])
    expect(isChatAppHidden("provider:telegram")).toBe(true)
    expect(isChatAppHidden("provider:slack")).toBe(false)

    view.unmount()

    // Also verify the no-QueryClient fallback flushes account switches.
    setAuthUser({ uid: "user-1" })
    render(() => <Harness />)
    flush()
    await flushMicrotasks()
    expect(chatAppOrder()).toEqual(["provider:telegram", "provider:discord"])

    setAuthUser({ uid: "user-2" })
    flush()
    await flushMicrotasks()
    expect(chatAppOrder()).toEqual(["agent:ai-codex", "provider:slack"])
    expect(isChatAppHidden("provider:telegram")).toBe(true)
  })

  it("preserves local order when an older backend omits preferences.chatApps", () => {
    localStorage.setItem(
      chatAppsPrefsStorageKey("user-1"),
      JSON.stringify({
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: [],
      })
    )
    const queryClient = new QueryClient()
    setRemoteProfile(makeProfile(undefined))

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()

    expect(chatAppOrder()).toEqual(["provider:slack", "provider:telegram"])
  })
})
