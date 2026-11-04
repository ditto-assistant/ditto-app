import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  user: {
    uid: "uid-1",
    email: "new.user+signup@example.com",
    displayName: "New User",
  } as { uid: string; email: string; displayName: string | null },
  profile: {
    data: undefined as
      | {
          handle?: string
          username?: string
          email?: string
          firstName?: string
          lastName?: string
        }
      | undefined,
    isSuccess: false,
    isRefetchError: false,
    isPending: true,
    isLoading: true,
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => state.user }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => state.profile,
}))

import { useProfileIdentity } from "./ProfileMenu"

const identity = () =>
  createRoot((dispose) => {
    const value = useProfileIdentity()
    const read = { name: value.name(), detail: value.detail() }
    dispose()
    return read
  })

const loaded = (data: NonNullable<typeof state.profile.data>) => {
  state.profile = {
    data,
    isSuccess: true,
    isRefetchError: false,
    isPending: false,
    isLoading: false,
  }
}

describe("useProfileIdentity (DITTO-1795)", () => {
  beforeEach(() => {
    state.user = {
      uid: "uid-1",
      email: "new.user+signup@example.com",
      displayName: "New User",
    }
    state.profile = {
      data: undefined,
      isSuccess: false,
      isRefetchError: false,
      isPending: true,
      isLoading: true,
    }
  })

  it("never puts the account email in the secondary line of a user with no handle", () => {
    loaded({ email: "new.user+signup@example.com" })
    const { name, detail } = identity()
    expect(name).toBe("New User")
    expect(detail).toBe("")
  })

  it("shows the handle when there is one", () => {
    loaded({ handle: "@newuser", email: "new.user+signup@example.com" })
    expect(identity().detail).toBe("@newuser")
  })

  it("does not flash the email while the profile loads", () => {
    const { detail } = identity()
    expect(detail).toBe("")
  })

  it("never names a nameless account by its full address while loading", () => {
    state.user = { ...state.user, displayName: null }
    const { name } = identity()
    expect(name).not.toContain("@")
  })
})
