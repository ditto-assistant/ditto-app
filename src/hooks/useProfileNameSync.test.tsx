import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isProfileNameSyncing, ProfileNameSync } from "./useProfileNameSync"

const mocks = vi.hoisted(() => {
  const state = {
    user: () =>
      ({
        uid: "user-1",
        displayName: "Peyton Spencer",
      }) as { uid: string; displayName?: string | null },
    setUser: (_user: { uid: string; displayName?: string | null }) => {},
    data: () => undefined as any,
    setData: (_data: any) => {},
    isPlaceholderData: () => false,
    setIsPlaceholderData: (_value: boolean) => {},
  }
  return {
    state,
    userQuery: {
      get isSuccess() {
        return true
      },
      get data() {
        return state.data()
      },
      get isPlaceholderData() {
        return state.isPlaceholderData()
      },
    },
    updateUserName: vi.fn(),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.state.user() }),
}))

vi.mock("./useUser", () => ({
  useUser: () => mocks.userQuery,
  userQueryKey: (id: string | undefined) => ["user", id],
}))

vi.mock("@/api/updateUserName", () => ({
  updateUserName: mocks.updateUserName,
}))

vi.mock("@/api/getUser", () => ({
  normalizeUserHandle: (u: unknown) => u,
}))

describe("ProfileNameSync", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const [user, setUser] = createSignal<{
      uid: string
      displayName?: string | null
    }>({ uid: "user-1", displayName: "Peyton Spencer" })
    const [data, setData] = createSignal<any>(undefined)
    const [isPlaceholderData, setIsPlaceholderData] = createSignal(false)
    mocks.state.user = user
    mocks.state.setUser = setUser
    mocks.state.data = data
    mocks.state.setData = setData
    mocks.state.isPlaceholderData = isPlaceholderData
    mocks.state.setIsPlaceholderData = setIsPlaceholderData
    mocks.updateUserName.mockReset()
    mocks.updateUserName.mockResolvedValue({
      ok: { firstName: "Peyton", lastName: "Spencer" },
    })
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  const mount = () =>
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ProfileNameSync />
      </QueryClientProvider>
    ))

  const setProfile = (profile: { firstName?: string; lastName?: string }) => {
    queryClient.setQueryData(["user", mocks.state.user().uid], profile)
    mocks.state.setData(profile)
  }

  it("backfills missing backend name from auth displayName and updates cache", async () => {
    setProfile({ firstName: "", lastName: "" })
    flush()
    mount()
    await waitFor(() =>
      expect(mocks.updateUserName).toHaveBeenCalledWith({
        firstName: "Peyton",
        lastName: "Spencer",
      })
    )
    await waitFor(() =>
      expect(queryClient.getQueryData(["user", "user-1"])).toEqual({
        firstName: "Peyton",
        lastName: "Spencer",
      })
    )
    await waitFor(() => expect(isProfileNameSyncing("user-1")).toBe(false))
  })

  it("does not overwrite an existing backend firstName", async () => {
    setProfile({ firstName: "Preferred", lastName: "" })
    flush()
    mount()
    await Promise.resolve()
    flush()
    expect(mocks.updateUserName).not.toHaveBeenCalled()
  })

  it("preserves an existing backend lastName when displayName has only one word", async () => {
    mocks.state.setUser({ uid: "user-1", displayName: "Peyton" })
    setProfile({ firstName: "", lastName: "Spencer" })
    flush()
    mount()
    await waitFor(() =>
      expect(mocks.updateUserName).toHaveBeenCalledWith({
        firstName: "Peyton",
        lastName: "Spencer",
      })
    )
  })

  it("does nothing when auth displayName is absent or a synthetic wallet address", async () => {
    mocks.state.setUser({ uid: "user-1", displayName: "5Grw…utQY" })
    setProfile({ firstName: "", lastName: "" })
    flush()
    mount()
    await Promise.resolve()
    flush()
    expect(mocks.updateUserName).not.toHaveBeenCalled()
  })

  it("tracks in-flight syncing state until updateUserName resolves", async () => {
    let resolveUpdate!: (value: unknown) => void
    mocks.updateUserName.mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve
      })
    )
    setProfile({ firstName: "", lastName: "" })
    flush()
    mount()
    await waitFor(() => expect(isProfileNameSyncing("user-1")).toBe(true))
    resolveUpdate({ ok: { firstName: "Peyton", lastName: "Spencer" } })
    await waitFor(() => expect(isProfileNameSyncing("user-1")).toBe(false))
  })
})
