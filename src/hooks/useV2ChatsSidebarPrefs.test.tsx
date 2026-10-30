import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SidebarPreferences, User } from "@/api/getUser"
import {
  resetV2ChatsSidebarPrefsForTests,
  useV2ChatsSidebarPrefs,
} from "./useV2ChatsSidebarPrefs"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "user-1" } as { uid: string } | null,
  kgID: "" as string | undefined,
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
vi.mock("@/hooks/useUser", () => ({ useUser: () => mocks.userQuery }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
}))
vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))
vi.mock("@/hooks/useModelPreferences", () => ({
  mergeUserProfileUpdate: (_current: User | undefined, next: User) => next,
}))

const makeUser = (sidebar?: SidebarPreferences): User =>
  ({
    balance: 0,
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
        mainModel: "gpt-4o",
        programmerModel: "gpt-4o",
        imageModel: "gpt-image-2",
        imageModelSize: "1024x1024",
      },
      theme: "system",
      tools: { imageGeneration: true, googleSearch: true, readLinks: true },
      reasoningEffort: "medium",
      ...(sidebar ? { sidebar } : {}),
    },
  }) as unknown as User

describe("useV2ChatsSidebarPrefs", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    localStorage.clear()
    resetV2ChatsSidebarPrefsForTests()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.authUser = { uid: "user-1" }
    mocks.kgID = ""
    mocks.userQuery.data = undefined
    mocks.userQuery.isPending = false
    mocks.updateUserPreferences.mockReset()
    mocks.updateUserPreferences.mockResolvedValue(makeUser())
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  const renderPrefs = () => {
    let prefs!: ReturnType<typeof useV2ChatsSidebarPrefs>
    const Harness = () => {
      prefs = useV2ChatsSidebarPrefs()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return () => prefs
  }

  it("defaults to agents sorted by last activity", () => {
    const prefs = renderPrefs()

    flush()
    expect(prefs().organize()).toBe("by-agent")
    flush()
    expect(prefs().sort()).toBe("updated")
    flush()
    expect(prefs().deviceOnly()).toBe(false)
  })

  it("ignores historical one-list defaults while preserving account sort", async () => {
    mocks.userQuery.data = makeUser({ organize: "one-list", sort: "priority" })
    const prefs = renderPrefs()

    await waitFor(() => expect(prefs().organize()).toBe("by-agent"))
    flush()
    expect(prefs().sort()).toBe("priority")
    flush()
    expect(
      JSON.parse(localStorage.getItem("ditto.v2.chatsSidebar.synced")!)
    ).toEqual({ organize: "one-list", sort: "priority" })
  })

  it("saves a change to the account and applies it immediately", async () => {
    const prefs = renderPrefs()
    prefs().setSort("priority")
    flush()

    flush()
    expect(prefs().sort()).toBe("priority")
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        sidebar: { sort: "priority" },
      })
    )
  })

  it("keeps the user's choice when the backend rejects the field", async () => {
    mocks.updateUserPreferences.mockRejectedValue(new Error("unknown field"))
    const prefs = renderPrefs()

    prefs().setSort("manual")
    flush()
    await waitFor(() => expect(mocks.updateUserPreferences).toHaveBeenCalled())

    // Cosmetic preference: reverting the list a second after the click would
    // read as the menu being broken.
    flush()
    expect(prefs().sort()).toBe("manual")
    // And it stops asking, rather than 400ing on every later change.
    mocks.updateUserPreferences.mockClear()
    prefs().setSort("priority")
    flush()
    await waitFor(() => expect(prefs().sort()).toBe("priority"))
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  it("shows Recents only after an explicit selection, even with a cached one-list default", () => {
    localStorage.setItem(
      "ditto.v2.chatsSidebar.synced",
      JSON.stringify({ organize: "one-list", sort: "updated" })
    )
    localStorage.setItem(
      "ditto.v2.chatsSidebar.device",
      JSON.stringify({ organize: "one-list" })
    )
    resetV2ChatsSidebarPrefsForTests()
    const prefs = renderPrefs()
    flush()
    expect(prefs().organize()).toBe("by-agent")
    prefs().setOrganize("one-list")
    flush()
    flush()
    expect(prefs().organize()).toBe("one-list")
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  it("pins to this device without touching the account", async () => {
    mocks.userQuery.data = makeUser({ organize: "by-agent", sort: "updated" })
    const prefs = renderPrefs()
    await waitFor(() => expect(prefs().sort()).toBe("updated"))

    prefs().setDeviceOnly(true)
    flush()
    flush()
    expect(prefs().deviceOnly()).toBe(true)
    mocks.updateUserPreferences.mockClear()

    prefs().setSort("manual")
    flush()
    flush()
    expect(prefs().sort()).toBe("manual")
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
    flush()
    expect(
      JSON.parse(localStorage.getItem("ditto.v2.chatsSidebar.device")!)
    ).toEqual({ organize: "by-agent", sort: "manual" })
    // The account value is untouched, so another device still sees it.
    flush()
    expect(
      JSON.parse(localStorage.getItem("ditto.v2.chatsSidebar.synced")!).sort
    ).toBe("updated")
  })

  it("seeds a manual order once and then moves rows within it", async () => {
    const prefs = renderPrefs()
    await waitFor(() => expect(prefs().manualOrder("root")).toEqual([]))

    prefs().seedManualOrder("root", ["a", "b", "c"])
    flush()
    expect(prefs().manualOrder("root")).toEqual(["a", "b", "c"])
    // Seeding is idempotent: a later settled list must not overwrite the
    // arrangement the user has been dragging.
    prefs().seedManualOrder("root", ["c", "b", "a"])
    flush()
    expect(prefs().manualOrder("root")).toEqual(["a", "b", "c"])

    prefs().moveInManualOrder("root", ["a", "b", "c"], "a", 2)
    flush()
    expect(prefs().manualOrder("root")).toEqual(["b", "c", "a"])
    flush()
    expect(
      JSON.parse(
        localStorage.getItem("ditto.v2.chatsSidebar.manualOrder:user-1:")!
      )
    ).toEqual({ root: ["b", "c", "a"] })
  })
})
