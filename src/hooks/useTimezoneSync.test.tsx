import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TimezoneSync } from "./useTimezoneSync"

const mocks = vi.hoisted(() => {
  const state = {
    user: () => ({ uid: "user-1" }),
    setUser: (_user: { uid: string }) => {},
    data: () => undefined as any,
    setData: (_data: any) => {},
    isPlaceholderData: () => false,
    setIsPlaceholderData: (_value: boolean) => {},
    browserTimezone: "America/Los_Angeles" as string | undefined,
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
    updateUserPreferences: vi.fn(),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.state.user() }),
}))

vi.mock("./useUser", () => ({
  useUser: () => mocks.userQuery,
  userQueryKey: (id: string | undefined) => ["user", id],
}))

vi.mock("@/lib/time", () => ({
  resolveBrowserTimezone: () => mocks.state.browserTimezone,
}))

vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: mocks.updateUserPreferences,
}))

vi.mock("@/api/getUser", () => ({
  normalizeUserHandle: (u: unknown) => u,
}))

const profileWithTimezone = (timezone?: string) => ({
  preferences: timezone === undefined ? {} : { timezone },
})

describe("TimezoneSync", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const [user, setUser] = createSignal({ uid: "user-1" })
    const [data, setData] = createSignal<any>(undefined)
    const [isPlaceholderData, setIsPlaceholderData] = createSignal(false)
    mocks.state.user = user
    mocks.state.setUser = setUser
    mocks.state.data = data
    mocks.state.setData = setData
    mocks.state.isPlaceholderData = isPlaceholderData
    mocks.state.setIsPlaceholderData = setIsPlaceholderData
    mocks.state.browserTimezone = "America/Los_Angeles"
    mocks.updateUserPreferences.mockReset()
    mocks.updateUserPreferences.mockResolvedValue({ uid: "user-1" })
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  const mount = () =>
    render(() => (
      <QueryClientProvider client={queryClient}>
        <TimezoneSync />
      </QueryClientProvider>
    ))

  const setProfile = (profile: ReturnType<typeof profileWithTimezone>) => {
    queryClient.setQueryData(["user", mocks.state.user().uid], profile)
    mocks.state.setData(profile)
  }

  it("stores the device zone when the server has none", async () => {
    setProfile(profileWithTimezone(undefined))
    flush()
    mount()
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        timezone: "America/Los_Angeles",
      })
    )
  })

  it("updates a stale stored zone after the user moves", async () => {
    setProfile(profileWithTimezone("America/New_York"))
    flush()
    mount()
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        timezone: "America/Los_Angeles",
      })
    )
  })

  it("writes nothing when the stored zone already matches", async () => {
    setProfile(profileWithTimezone("America/Los_Angeles"))
    flush()
    mount()
    await new Promise((r) => setTimeout(r, 20))
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  it("waits for the profile before syncing", async () => {
    mount()
    await new Promise((r) => setTimeout(r, 20))
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
    setProfile(profileWithTimezone(undefined))
    flush()
    await waitFor(() => expect(mocks.updateUserPreferences).toHaveBeenCalled())
  })

  it("swallows a failed write", async () => {
    setProfile(profileWithTimezone(undefined))
    flush()
    mocks.updateUserPreferences.mockRejectedValue(new Error("offline"))
    mount()
    await waitFor(() => expect(mocks.updateUserPreferences).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
  })

  it("syncs each account once when switching accounts", async () => {
    setProfile(profileWithTimezone(undefined))
    flush()
    mount()
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)
    )

    {
      mocks.state.setUser({ uid: "user-2" })
      mocks.state.setIsPlaceholderData(true)
    }
    await new Promise((r) => setTimeout(r, 20))
    flush()
    expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(1)

    {
      setProfile(profileWithTimezone("America/New_York"))
      flush()
      mocks.state.setIsPlaceholderData(false)
    }
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledTimes(2)
    )
  })

  it("does not overwrite a stored zone when the device zone is unavailable", async () => {
    mocks.state.browserTimezone = undefined
    setProfile(profileWithTimezone("America/New_York"))
    flush()
    mount()
    await new Promise((r) => setTimeout(r, 20))
    flush()
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })
})
