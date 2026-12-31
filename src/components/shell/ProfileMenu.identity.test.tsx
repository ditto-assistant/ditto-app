import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  user: {
    uid: "uid-1",
    email: "new.user+signup@example.com",
    displayName: "New User",
    photoURL: null as string | null,
  } as {
    uid: string
    email: string
    displayName: string | null
    photoURL?: string | null
  } | null,
  isLoading: false,
  activeAccountID: "default",
  accountSessions: [] as Array<{
    id: string
    uid: string
    email: string | null
    displayName: string | null
    photoURL: string | null
    lastActiveAt: number
    profile?: {
      name: string | null
      handle: string | null
      avatarURL: string | null
    }
  }>,
  profile: {
    data: undefined as
      | {
          balance?: number
          handle?: string
          username?: string
          email?: string
          firstName?: string
          lastName?: string
          avatarURL?: string
        }
      | undefined,
    isSuccess: false,
    isRefetchError: false,
    isPending: true,
    isLoading: true,
    isPlaceholderData: false,
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => state.user,
    isLoading: () => state.isLoading,
    activeAccountID: () => state.activeAccountID,
    accountSessions: () => state.accountSessions,
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => state.profile,
}))

import { useProfileIdentity } from "./ProfileMenu"

const identity = () =>
  createRoot((dispose) => {
    const value = useProfileIdentity()
    const read = {
      balance: value.balance(),
      name: value.name(),
      detail: value.detail(),
      initials: value.initials(),
      avatarURL: value.avatarURL(),
    }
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
    isPlaceholderData: false,
  }
}

describe("useProfileIdentity (DITTO-1795)", () => {
  beforeEach(() => {
    state.user = {
      uid: "uid-1",
      email: "new.user+signup@example.com",
      displayName: "New User",
      photoURL: null,
    }
    state.isLoading = false
    state.activeAccountID = "default"
    state.accountSessions = []
    state.profile = {
      data: undefined,
      isSuccess: false,
      isRefetchError: false,
      isPending: true,
      isLoading: true,
      isPlaceholderData: false,
    }
  })

  it("distinguishes zero credits from an unresolved or switching account", () => {
    expect(identity().balance).toBeUndefined()
    loaded({ balance: 0 })
    expect(identity().balance).toBe(0)
    state.isLoading = true
    expect(identity().balance).toBeUndefined()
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
    state.user = { ...state.user!, displayName: null }
    const { name } = identity()
    expect(name).not.toContain("@")
  })

  // The query keeps the last account's profile while the next one loads.
  it("never shows the previous account's identity after a switch", () => {
    state.user = {
      uid: "uid-2",
      displayName: null,
      email: "second@example.com",
      photoURL: null,
    }
    loaded({
      firstName: "First",
      lastName: "Account",
      handle: "first",
      avatarURL: "https://example.com/first.jpg",
    })
    state.profile.isPlaceholderData = true

    const switching = identity()
    expect(switching.name).toBe("second")
    expect(switching.detail).toBe("")
    expect(switching.avatarURL).toBeUndefined()
  })

  it("paints the remembered profile photo and name while auth is restoring, and drops them when signed out", () => {
    state.user = null
    state.isLoading = true
    state.accountSessions = [
      {
        id: "default",
        uid: "uid-1",
        email: "peyton@omniaura.ai",
        displayName: "Peyton Spencer",
        photoURL: "https://example.com/provider.jpg",
        lastActiveAt: Date.now(),
        profile: {
          name: "Peyton Spencer",
          handle: "peyton",
          avatarURL: "https://example.com/ditto-avatar.jpg",
        },
      },
    ]

    const booting = identity()
    expect(booting.name).toBe("Peyton Spencer")
    expect(booting.detail).toBe("@peyton")
    expect(booting.avatarURL).toBe("https://example.com/ditto-avatar.jpg")
    expect(booting.initials).toBe("PS")

    // Once auth settles signed out, never show a remembered account's identity.
    state.isLoading = false
    const signedOut = identity()
    expect(signedOut.name).toBe("Your account")
    expect(signedOut.avatarURL).toBeUndefined()
  })

  it("stops falling back to a remembered avatar after the profile query settles without one", () => {
    state.user = {
      uid: "uid-1",
      displayName: "Peyton Spencer",
      email: "peyton@omniaura.ai",
      photoURL: null,
    }
    state.isLoading = false
    state.profile = {
      data: { firstName: "Peyton", lastName: "Spencer", avatarURL: undefined },
      isSuccess: true,
      isRefetchError: false,
      isPending: false,
      isLoading: false,
      isPlaceholderData: false,
    }
    state.accountSessions = [
      {
        id: "default",
        uid: "uid-1",
        email: "peyton@omniaura.ai",
        displayName: "Peyton Spencer",
        photoURL: "https://example.com/old-provider.jpg",
        lastActiveAt: Date.now(),
        profile: {
          name: "Peyton Spencer",
          handle: "peyton",
          avatarURL: "https://example.com/removed-avatar.jpg",
        },
      },
    ]

    const settled = identity()
    expect(settled.avatarURL).toBeUndefined()
  })
})
