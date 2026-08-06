import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TimezoneSync } from "./useTimezoneSync"

const mocks = vi.hoisted(() => {
  const state = {
    data: undefined as any,
    browserTimezone: "America/Los_Angeles",
  }
  return {
    state,
    userQuery: {
      get data() {
        return state.data
      },
    },
    updateUserPreferences: vi.fn(),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("./useUser", () => ({
  useUser: () => mocks.userQuery,
  userQueryKey: (id: string | undefined) => ["user", id],
}))

vi.mock("@/lib/time", () => ({
  getBrowserTimezone: () => mocks.state.browserTimezone,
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
    mocks.state.data = undefined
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

  // The whole point: the server has no other way to learn the zone, and without
  // one every "yesterday" and per-day timeline is cut in UTC.
  it("stores the device zone when the server has none", async () => {
    mocks.state.data = profileWithTimezone(undefined)
    mount()
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        timezone: "America/Los_Angeles",
      })
    )
  })

  it("updates a stale stored zone after the user moves", async () => {
    mocks.state.data = profileWithTimezone("America/New_York")
    mount()
    await waitFor(() =>
      expect(mocks.updateUserPreferences).toHaveBeenCalledWith({
        timezone: "America/Los_Angeles",
      })
    )
  })

  // A write on every cold start would be a PATCH per session for every user,
  // forever, to store a value that did not change.
  it("writes nothing when the stored zone already matches", async () => {
    mocks.state.data = profileWithTimezone("America/Los_Angeles")
    mount()
    await new Promise((r) => setTimeout(r, 20))
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  // An undefined profile is "not loaded yet", not "no zone stored". Acting on it
  // would write on every boot before the profile lands.
  it("waits for the profile instead of treating a pending read as empty", async () => {
    mocks.state.data = undefined
    mount()
    await new Promise((r) => setTimeout(r, 20))
    expect(mocks.updateUserPreferences).not.toHaveBeenCalled()
  })

  // Silent by design: the user never asked for this, and the server falls back
  // to UTC without it.
  it("swallows a failed write", async () => {
    mocks.state.data = profileWithTimezone(undefined)
    mocks.updateUserPreferences.mockRejectedValue(new Error("offline"))
    mount()
    await waitFor(() => expect(mocks.updateUserPreferences).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
  })
})
