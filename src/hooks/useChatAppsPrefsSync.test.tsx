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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: authUser }),
}))

vi.mock("@/hooks/useUser", () => ({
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
      return remoteProfile() ? 1 : 0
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

function Harness() {
  useChatAppsPrefsSync()
  return <div />
}

describe("useChatAppsPrefsSync", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChatAppsPrefsForTests()
    setAuthUser({ uid: "user-1" })
    setProfilePending(false)
    setRemoteProfile(undefined)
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
    expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
    expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
      chatApps: {
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      },
    })

    resolvePatch?.(
      makeProfile({
        order: ["provider:slack", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })
    )
    await Promise.resolve()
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
