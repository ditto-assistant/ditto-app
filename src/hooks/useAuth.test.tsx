/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEV_API_BASE_LOCAL_STORAGE_KEY } from "@/lib/apiBase"
import { AuthProvider, useAuth } from "./useAuth"

const firebaseMocks = vi.hoisted(() => {
  const unsubscribeAuth = vi.fn()
  return {
    auth: {
      currentUser: null,
      onAuthStateChanged: vi.fn((callback: (user: null) => void) => {
        Promise.resolve().then(() => callback(null))
        return unsubscribeAuth
      }),
    },
    unsubscribeAuth,
    beginAddAccountSession: vi.fn(),
    removeAccountSession: vi.fn(() => Promise.resolve()),
    setActiveAccountSession: vi.fn(),
  }
})

const capacitorMocks = vi.hoisted(() => ({
  isNativePlatform: false,
  nativeSignOut: vi.fn(() => Promise.resolve()),
}))

const revenueCatMocks = vi.hoisted(() => ({
  initRevenueCatPurchases: vi.fn(() => Promise.resolve()),
  logOutRevenueCatPurchases: vi.fn(() => Promise.resolve()),
}))

const queryClientMocks = vi.hoisted(() => ({
  clearQueryCaches: vi.fn(),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capacitorMocks.isNativePlatform,
  },
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signOut: capacitorMocks.nativeSignOut,
  },
}))

vi.mock("@/lib/firebase", () => ({
  ACCOUNT_SESSIONS_STORAGE_KEY: "ditto.auth.accounts.v1",
  ACTIVE_ACCOUNT_STORAGE_KEY: "ditto.auth.activeAccount.v1",
  beginAddAccountSession: firebaseMocks.beginAddAccountSession,
  getActiveAccountID: () => "default",
  getActiveAuth: () => firebaseMocks.auth,
  hydrateAccountSession: vi.fn(),
  listSignedInUsers: vi.fn(async () => []),
  listAccountSessions: () => [],
  onAccountSessionsChanged: vi.fn(() => vi.fn()),
  onActiveAuthChanged: vi.fn(() => vi.fn()),
  removeAccountSession: firebaseMocks.removeAccountSession,
  setActiveAccountSession: firebaseMocks.setActiveAccountSession,
  syncActiveAccountSession: vi.fn(),
}))

vi.mock("../lib/sharedSession", () => ({
  enrollAccount: vi.fn(async () => false),
  mirrorRemove: vi.fn(async () => false),
  mirrorSignIn: vi.fn(async () => false),
  mirrorSwitch: vi.fn(async () => false),
  readSharedSession: vi.fn(async () => null),
  requestHandoff: vi.fn(async () => null),
  sharedSessionSupported: () => false,
}))

vi.mock("../lib/revenueCatPurchases", () => ({
  initRevenueCatPurchases: revenueCatMocks.initRevenueCatPurchases,
  logOutRevenueCatPurchases: revenueCatMocks.logOutRevenueCatPurchases,
}))

vi.mock("../lib/queryClient", () => ({
  clearQueryCaches: queryClientMocks.clearQueryCaches,
}))

function SignOutButton() {
  const auth = useAuth()
  return <button onClick={() => void auth.signOut()}>Sign out</button>
}

function AuthActionButtons() {
  const auth = useAuth()
  return (
    <>
      <span data-testid="account-state-version">
        {auth.accountScopedStateVersion()}
      </span>
      <button onClick={() => void auth.addAccount()}>Add account</button>
      <button onClick={() => void auth.switchAccount("account-2")}>
        Switch account
      </button>
      <button onClick={() => void auth.removeAccount("default")}>
        Remove account
      </button>
    </>
  )
}

describe("AuthProvider signOut", () => {
  beforeEach(() => {
    capacitorMocks.isNativePlatform = false
    localStorage.clear()
    vi.clearAllMocks()
  })

  it("clears logout storage while preserving the selected dev API endpoint", async () => {
    localStorage.setItem("hasSeenTOS", "true")
    localStorage.setItem(
      DEV_API_BASE_LOCAL_STORAGE_KEY,
      "https://staging-api-4.heyditto.ai"
    )
    localStorage.setItem("transient-chat-state", "remove-me")

    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => {
      expect(localStorage.getItem("transient-chat-state")).toBeNull()
    })
    expect(localStorage.getItem("hasSeenTOS")).toBe("true")
    expect(localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    await waitFor(() => {
      expect(queryClientMocks.clearQueryCaches).toHaveBeenCalledTimes(1)
    })
  })

  it("resets the Capacitor native auth bridge before adding another account on native", async () => {
    capacitorMocks.isNativePlatform = true

    render(() => (
      <AuthProvider>
        <AuthActionButtons />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Add account" }))

    await waitFor(() => {
      expect(capacitorMocks.nativeSignOut).toHaveBeenCalledTimes(1)
    })
    expect(revenueCatMocks.logOutRevenueCatPurchases).toHaveBeenCalledTimes(1)
    expect(firebaseMocks.beginAddAccountSession).toHaveBeenCalledTimes(1)
    expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
  })

  it("resets the Capacitor native auth bridge before switching accounts on native", async () => {
    capacitorMocks.isNativePlatform = true

    render(() => (
      <AuthProvider>
        <AuthActionButtons />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Switch account" }))

    await waitFor(() => {
      expect(capacitorMocks.nativeSignOut).toHaveBeenCalledTimes(1)
    })
    expect(revenueCatMocks.logOutRevenueCatPurchases).toHaveBeenCalledTimes(1)
    expect(firebaseMocks.setActiveAccountSession).toHaveBeenCalledWith(
      "account-2"
    )
    expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
  })

  it("bumps account-scoped state version when switching accounts", async () => {
    render(() => (
      <AuthProvider>
        <AuthActionButtons />
      </AuthProvider>
    ))

    expect(screen.getByTestId("account-state-version")).toHaveTextContent("0")

    fireEvent.click(screen.getByRole("button", { name: "Switch account" }))

    await waitFor(() => {
      expect(screen.getByTestId("account-state-version")).toHaveTextContent("1")
    })
    expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
  })

  it("clears account-scoped state before awaiting active account removal fallback", async () => {
    let finishRemoval!: () => void
    firebaseMocks.removeAccountSession.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRemoval = resolve
      })
    )

    render(() => (
      <AuthProvider>
        <AuthActionButtons />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Remove account" }))

    await waitFor(() => {
      expect(screen.getByTestId("account-state-version")).toHaveTextContent("1")
    })
    expect(firebaseMocks.removeAccountSession).toHaveBeenCalledWith("default")
    expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()

    finishRemoval()
    await Promise.resolve()
    expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
  })
})
