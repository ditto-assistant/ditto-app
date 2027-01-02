/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import { DEV_API_BASE_LOCAL_STORAGE_KEY } from "@/lib/apiBase"
import { revalidateCredential } from "@/lib/sessionRevocation"
import { scopeSurfaceDraft } from "@/lib/surfaceDraftSession"
import { registerAccountTransitionParticipant } from "@/lib/accountTransition"
import type { EnrollOutcome, SharedSession } from "@/lib/sharedSession"
import type { User } from "firebase/auth"
import { getToken } from "@/api/auth"
import {
  fetchWithDittoHeaders,
  fetchWithDittoHeadersForUser,
} from "@/lib/fetch"
import { IDBFactory } from "fake-indexeddb"
import {
  openWorkbookSession,
  readStoredWorkbook,
  workbookSlot,
  writeStoredWorkbook,
} from "@/components/workbook/workbookDrafts"
import {
  personalPRThreadSummary,
  rememberPersonalPRThread,
} from "@/lib/codeThreads"
import { fileDraftKey } from "@/lib/fileDrafts"
import { mirrorRemove } from "@/lib/sharedSession"
import { AuthProvider, useAuth } from "./useAuth"

const firebaseMocks = vi.hoisted(() => {
  const unsubscribeAuth = vi.fn()
  const state = {
    emittedUser: null as Record<string, unknown> | null,
    beforeChange: null as null | ((user: unknown) => Promise<void>),
    abortChange: null as null | (() => void),
    observer: null as null | ((user: unknown) => void),
    sessions: [] as Array<{ id: string; uid?: string; email: string | null }>,
    activeAccountID: "default",
  }
  return {
    state,
    auth: {
      currentUser: null as Record<string, unknown> | null,
      beforeAuthStateChanged: vi.fn(
        (callback: (user: unknown) => Promise<void>, abort: () => void) => {
          state.beforeChange = callback
          state.abortChange = abort
          return vi.fn()
        }
      ),
      onAuthStateChanged: vi.fn((callback: (user: unknown) => void) => {
        state.observer = callback
        Promise.resolve().then(() => {
          firebaseMocks.auth.currentUser = state.emittedUser
          callback(state.emittedUser)
        })
        return unsubscribeAuth
      }),
    },
    unsubscribeAuth,
    beginAddAccountSession: vi.fn(),
    hydrateAccountSession: vi.fn(),
    listSignedInUsers: vi.fn(
      async (): Promise<Array<{ accountID: string; user: unknown }>> => []
    ),
    removeAccountSession: vi.fn(() => Promise.resolve()),
    removeAllAccountSessions: vi.fn(() => Promise.resolve()),
    restoreAccountSessionUser: vi.fn(
      async (_accountID: string): Promise<unknown> => null
    ),
    setActiveAccountSession: vi.fn(),
    syncActiveAccountSession: vi.fn(),
  }
})

afterEach(() => {
  firebaseMocks.auth.currentUser = null
  firebaseMocks.state.beforeChange = null
  firebaseMocks.state.abortChange = null
  firebaseMocks.state.observer = null
})

const sharedSessionMocks = vi.hoisted(() => ({
  supported: false,
  enrollAccount: vi.fn(
    async (_user: unknown): Promise<EnrollOutcome> => "failed"
  ),
  mirrorSwitch: vi.fn(async (_userID: string) => false),
  readSharedSession: vi.fn(async (): Promise<SharedSession | null> => null),
  requestHandoff: vi.fn(
    async (_userID: string): Promise<string | null> => null
  ),
}))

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
  forgetAccountQueries: vi.fn(),
  invalidateQueries: vi.fn(async () => {}),
}))

const toastMocks = vi.hoisted(() => ({ error: vi.fn() }))

vi.mock("@/lib/toast", () => ({ toast: { error: toastMocks.error } }))

const notificationMocks = vi.hoisted(() => ({
  unregisterDevice: vi.fn(() => Promise.resolve()),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capacitorMocks.isNativePlatform,
    getPlatform: () => (capacitorMocks.isNativePlatform ? "ios" : "web"),
  },
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signOut: capacitorMocks.nativeSignOut,
  },
}))

vi.mock("@/api/nativeNotifications", () => ({
  unregisterNativeNotificationDevice: notificationMocks.unregisterDevice,
}))

const webPushMocks = vi.hoisted(() => ({ supported: false }))
vi.mock("@/lib/webPush", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/webPush")>()),
  isWebPushSupported: () => webPushMocks.supported,
}))

vi.mock("@/lib/deviceId", () => ({
  APP_VERSION: "test",
  getDeviceID: () => "test-device-id",
}))

vi.mock("@/lib/firebase", () => ({
  ACCOUNT_SESSIONS_STORAGE_KEY: "ditto.auth.accounts.v1",
  ACTIVE_ACCOUNT_STORAGE_KEY: "ditto.auth.activeAccount.v1",
  beginAddAccountSession: firebaseMocks.beginAddAccountSession,
  DEFAULT_ACCOUNT_ID: "default",
  getActiveAccountID: () => firebaseMocks.state.activeAccountID,
  getActiveAuth: () => firebaseMocks.auth,
  hydrateAccountSession: firebaseMocks.hydrateAccountSession,
  listSignedInUsers: firebaseMocks.listSignedInUsers,
  listAccountSessions: () => firebaseMocks.state.sessions,
  onAccountSessionsChanged: vi.fn(() => vi.fn()),
  onActiveAuthChanged: vi.fn(() => vi.fn()),
  removeAccountSession: firebaseMocks.removeAccountSession,
  removeAllAccountSessions: firebaseMocks.removeAllAccountSessions,
  restoreAccountSessionUser: firebaseMocks.restoreAccountSessionUser,
  setActiveAccountSession: firebaseMocks.setActiveAccountSession,
  syncActiveAccountSession: firebaseMocks.syncActiveAccountSession,
}))

vi.mock("../lib/sharedSession", () => ({
  enrollAccount: sharedSessionMocks.enrollAccount,
  mirrorRemove: vi.fn(async () => false),
  mirrorSignIn: vi.fn(async () => false),
  mirrorSwitch: sharedSessionMocks.mirrorSwitch,
  readSharedSession: sharedSessionMocks.readSharedSession,
  requestHandoff: sharedSessionMocks.requestHandoff,
  sharedSessionSupported: () => sharedSessionMocks.supported,
}))

vi.mock("../lib/revenueCatPurchases", () => ({
  initRevenueCatPurchases: revenueCatMocks.initRevenueCatPurchases,
  logOutRevenueCatPurchases: revenueCatMocks.logOutRevenueCatPurchases,
}))

// Unrelated to these tests, and it reaches for the real query client on a
// timer as soon as a user signs in.
vi.mock("../lib/prefetchQueries", () => ({
  prefetchQueries: vi.fn(),
}))

vi.mock("../lib/queryClient", () => ({
  clearQueryCaches: queryClientMocks.clearQueryCaches,
  forgetAccountQueries: queryClientMocks.forgetAccountQueries,
  queryClient: { invalidateQueries: queryClientMocks.invalidateQueries },
}))

function SignOutButton() {
  const auth = useAuth()
  return <button onClick={() => void auth.signOut()}>Sign out</button>
}

function CurrentAccount() {
  const auth = useAuth()
  return (
    <span data-testid="current-account">
      {auth.user()?.uid ?? "signed-out"}
    </span>
  )
}

function CurrentPrincipal() {
  const auth = useAuth()
  return (
    <span data-testid="current-principal">
      {String(auth.isCurrentPrincipal())}
    </span>
  )
}

describe("auth account transitions", () => {
  beforeEach(() => {
    firebaseMocks.state.emittedUser = { uid: "account-a", email: null }
    firebaseMocks.state.sessions = []
    vi.clearAllMocks()
  })

  it("reactively reports a cross-tab principal change and return while composition delays publication", async () => {
    let finish!: () => void
    let composing = true
    let remove = () => {}
    try {
      render(() => (
        <AuthProvider>
          <CurrentAccount />
          <CurrentPrincipal />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "account-a"
        )
      )
      remove = registerAccountTransitionParticipant({
        waitUntilReady: () =>
          composing
            ? new Promise<void>((resolve) => {
                finish = resolve
              })
            : Promise.resolve(),
        ready: () => !composing,
        isolate: () => () => {},
      })
      expect(screen.getByTestId("current-principal")).toHaveTextContent("true")
      const original = firebaseMocks.auth.currentUser
      const next = { uid: "account-b", email: null }
      firebaseMocks.auth.currentUser = next
      firebaseMocks.state.observer!(next)
      await waitFor(() =>
        expect(screen.getByTestId("current-principal")).toHaveTextContent(
          "false"
        )
      )
      expect(screen.getByTestId("current-account")).toHaveTextContent(
        "account-a"
      )
      firebaseMocks.auth.currentUser = original
      firebaseMocks.state.observer!(original)
      await waitFor(() =>
        expect(screen.getByTestId("current-principal")).toHaveTextContent(
          "true"
        )
      )
      composing = false
      finish()
    } finally {
      remove()
    }
  })

  it("waits for the composer before a Firebase user change and restores on abort", async () => {
    let composing = true
    let finish!: () => void
    let visible = "account A draft"
    let remove = () => {}
    try {
      render(() => (
        <AuthProvider>
          <CurrentAccount />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "account-a"
        )
      )
      remove = registerAccountTransitionParticipant({
        waitUntilReady: () =>
          composing
            ? new Promise<void>((resolve) => (finish = resolve))
            : Promise.resolve(),
        ready: () => !composing,
        isolate: () => {
          const previous = visible
          visible = ""
          return () => {
            visible = previous
          }
        },
      })
      const before = firebaseMocks.state.beforeChange!(null)
      await Promise.resolve()
      expect(visible).toBe("account A draft")
      expect(firebaseMocks.auth.currentUser?.uid).toBe("account-a")
      composing = false
      finish()
      await before
      expect(visible).toBe("")
      firebaseMocks.state.abortChange!()
      expect(visible).toBe("account A draft")
    } finally {
      remove()
    }
  })

  it("does not let a no-op switch supersede a sign-in waiting for composition", async () => {
    let composing = true
    let finish!: () => void
    let remove = () => {}
    let auth!: ReturnType<typeof useAuth>
    function CaptureAuth() {
      auth = useAuth()
      return null
    }
    try {
      render(() => (
        <AuthProvider>
          <CaptureAuth />
          <CurrentAccount />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "account-a"
        )
      )
      remove = registerAccountTransitionParticipant({
        waitUntilReady: () =>
          composing
            ? new Promise<void>((resolve) => (finish = resolve))
            : Promise.resolve(),
        ready: () => !composing,
        isolate: () => () => {},
      })
      const before = firebaseMocks.state.beforeChange!({ uid: "account-b" })
      await Promise.resolve()
      await auth.switchAccount(firebaseMocks.state.activeAccountID)
      composing = false
      finish()
      await expect(before).resolves.toBeUndefined()
    } finally {
      remove()
    }
  })

  it("restores the old surface if sign-out fails after Firebase preparation", async () => {
    let visible = "account A draft"
    let remove = () => {}
    let signOut!: () => Promise<void>
    const Capture = () => {
      const auth = useAuth()
      signOut = auth.signOut
      return <CurrentAccount />
    }
    try {
      render(() => (
        <AuthProvider>
          <Capture />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "account-a"
        )
      )
      remove = registerAccountTransitionParticipant({
        waitUntilReady: async () => {},
        ready: () => true,
        isolate: () => {
          visible = ""
          return () => {
            visible = "account A draft"
          }
        },
      })
      firebaseMocks.removeAccountSession.mockImplementationOnce(async () => {
        await firebaseMocks.state.beforeChange!(null)
        expect(visible).toBe("")
        throw new Error("storage failure")
      })
      await expect(signOut()).rejects.toThrow("storage failure")
      expect(visible).toBe("account A draft")
      expect(firebaseMocks.auth.currentUser?.uid).toBe("account-a")
    } finally {
      remove()
    }
  })

  it("delays publishing a cross-tab account change until the composer is isolated", async () => {
    let composing = true
    let finish!: () => void
    let visible = "account A draft"
    let remove = () => {}
    try {
      render(() => (
        <AuthProvider>
          <CurrentAccount />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "account-a"
        )
      )
      remove = registerAccountTransitionParticipant({
        waitUntilReady: () =>
          composing
            ? new Promise<void>((resolve) => (finish = resolve))
            : Promise.resolve(),
        ready: () => !composing,
        isolate: () => {
          visible = ""
          return () => {
            visible = "account A draft"
          }
        },
      })
      const next = { uid: "account-b", email: null }
      firebaseMocks.auth.currentUser = next
      firebaseMocks.state.observer!(next)
      await Promise.resolve()
      expect(screen.getByTestId("current-account")).toHaveTextContent(
        "account-a"
      )
      expect(visible).toBe("account A draft")
      composing = false
      finish()
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "account-b"
        )
      )
      expect(visible).toBe("")
    } finally {
      remove()
    }
  })
})

describe("credentialed work during a held cross-tab transition (DITTO-2482)", () => {
  const principal = (uid: string) => ({
    uid,
    email: `${uid}@example.test`,
    getIdToken: vi.fn(async () => `token-${uid}`),
  })
  let fetchMock: ReturnType<typeof vi.fn>
  let composing: boolean
  let finish: () => void
  let remove: () => void
  let auth!: ReturnType<typeof useAuth>

  function CaptureAuth() {
    auth = useAuth()
    return null
  }

  const settle = () => new Promise((done) => setTimeout(done, 0))
  const sentTokens = () =>
    fetchMock.mock.calls.map(([, init]) =>
      new Headers((init as RequestInit).headers).get("Authorization")
    )

  beforeEach(async () => {
    vi.clearAllMocks()
    firebaseMocks.state.sessions = []
    firebaseMocks.state.emittedUser = principal("account-a")
    fetchMock = vi.fn(async () => new Response("{}"))
    vi.stubGlobal("fetch", fetchMock)
    composing = true
    finish = () => {}
    render(() => (
      <AuthProvider>
        <CaptureAuth />
        <CurrentAccount />
      </AuthProvider>
    ))
    await waitFor(() =>
      expect(screen.getByTestId("current-account")).toHaveTextContent(
        "account-a"
      )
    )
    // An open IME composition in the old account's composer.
    remove = registerAccountTransitionParticipant({
      waitUntilReady: () =>
        composing
          ? new Promise<void>((resolve) => (finish = resolve))
          : Promise.resolve(),
      ready: () => !composing,
      isolate: () => () => {},
    })
  })

  afterEach(() => {
    remove()
    vi.unstubAllGlobals()
  })

  const changeInAnotherTab = (next: Record<string, unknown> | null) => {
    firebaseMocks.auth.currentUser = next
    firebaseMocks.state.observer!(next)
  }

  it("dispatches nothing from the old screen while composing, then refuses it", async () => {
    const accountA = firebaseMocks.auth.currentUser as unknown as User
    changeInAnotherTab(principal("account-b"))
    expect(screen.getByTestId("current-account")).toHaveTextContent("account-a")

    const settled: string[] = []
    const track = (name: string, work: Promise<unknown>) =>
      work.then(
        () => settled.push(`${name}:sent`),
        (error: Error) => settled.push(`${name}:${error.name}`)
      )
    // The old screen resolves its principal from Firebase, which is already B.
    const uncaptured = track(
      "uncaptured",
      fetchWithDittoHeaders((uid) => `/api/v2/users/${uid}/agents`, {
        method: "POST",
      })
    )
    const capturedA = track(
      "capturedA",
      fetchWithDittoHeadersForUser(accountA, "/api/v2/drafts", {
        method: "PATCH",
      })
    )
    const socketToken = track(
      "socketToken",
      getToken().then((result) => {
        if (result.err) throw result.err
      })
    )
    const providerToken = track("providerToken", auth.getToken())
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(settled).toEqual([])
    expect(screen.getByTestId("current-account")).toHaveTextContent("account-a")

    composing = false
    finish()
    await waitFor(() =>
      expect(screen.getByTestId("current-account")).toHaveTextContent(
        "account-b"
      )
    )
    await Promise.all([uncaptured, capturedA, socketToken, providerToken])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(settled.sort()).toEqual([
      "capturedA:AbortError",
      "providerToken:AbortError",
      "socketToken:AbortError",
      "uncaptured:AbortError",
    ])

    // Work started by the published account afterwards is not held.
    await fetchWithDittoHeaders((uid) => `/api/v2/users/${uid}/agents`)
    expect(sentTokens()).toEqual(["Bearer token-account-b"])
  })

  it("lets the original account continue when the other tab returns to it", async () => {
    const accountA = firebaseMocks.auth.currentUser as Record<string, unknown>
    changeInAnotherTab(principal("account-b"))
    const capturedA = fetchWithDittoHeadersForUser(
      accountA as unknown as User,
      "/api/v2/drafts",
      { method: "PATCH" }
    )
    const uncaptured = fetchWithDittoHeaders("/api/v2/drafts", {
      method: "PATCH",
    }).catch((error: Error) => error.name)
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()

    changeInAnotherTab(accountA)
    await capturedA
    // B's principal was resolved while held, so its request stays refused.
    expect(await uncaptured).toBe("AbortError")
    expect(sentTokens()).toEqual(["Bearer token-account-a"])
    expect(screen.getByTestId("current-account")).toHaveTextContent("account-a")
    composing = false
    finish()
  })

  it("keeps holding the old screen's work when the deferred switch fails", async () => {
    const accountA = firebaseMocks.auth.currentUser as Record<string, unknown>
    const removeFailing = registerAccountTransitionParticipant({
      waitUntilReady: () => Promise.reject(new Error("participant failed")),
      ready: () => false,
      isolate: () => () => {},
    })
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      changeInAnotherTab(principal("account-b"))
      await settle()
      expect(consoleError).toHaveBeenCalledWith(
        "Failed to apply auth transition:",
        expect.any(Error)
      )
      expect(screen.getByTestId("current-account")).toHaveTextContent(
        "account-a"
      )
      // The transition is over but the screen and Firebase still disagree.
      const late = fetchWithDittoHeaders("/api/v2/drafts", {
        method: "PATCH",
      }).catch((error: Error) => error.name)
      await settle()
      expect(fetchMock).not.toHaveBeenCalled()

      changeInAnotherTab(accountA)
      expect(await late).toBe("AbortError")
      await fetchWithDittoHeaders("/api/v2/drafts")
      expect(sentTokens()).toEqual(["Bearer token-account-a"])
    } finally {
      removeFailing()
      consoleError.mockRestore()
    }
  })

  it("lets a caller abort a token request held by the transition", async () => {
    changeInAnotherTab(principal("account-b"))
    const controller = new AbortController()
    const pending = getToken(undefined, controller.signal)
    await settle()
    const reason = new Error("turn fallback cancelled")
    controller.abort(reason)
    expect((await pending).err).toBe(reason)
    expect(fetchMock).not.toHaveBeenCalled()
    composing = false
    finish()
  })

  it("refuses the old account's work after it signs out in another tab", async () => {
    const accountA = firebaseMocks.auth.currentUser as unknown as User
    changeInAnotherTab(null)
    const capturedA = fetchWithDittoHeadersForUser(accountA, "/api/v2/drafts", {
      method: "PATCH",
    }).catch((error: Error) => error.name)
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    composing = false
    finish()
    expect(await capturedA).toBe("AbortError")
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

function SignOutAllButton() {
  const auth = useAuth()
  return (
    <button onClick={() => void auth.signOutAll().catch(() => {})}>
      Sign out of all
    </button>
  )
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
      <button onClick={() => void auth.removeAccount("account-2")}>
        Remove other
      </button>
    </>
  )
}

describe("AuthProvider signOut", () => {
  beforeEach(() => {
    capacitorMocks.isNativePlatform = false
    firebaseMocks.state.emittedUser = null
    firebaseMocks.state.sessions = []
    localStorage.clear()
    vi.clearAllMocks()
  })

  it.each([
    { platform: "native", isNativePlatform: true, calls: 1 },
    { platform: "web", isNativePlatform: false, calls: 0 },
  ])(
    "sets up store billing $calls times on $platform",
    async ({ isNativePlatform, calls }) => {
      capacitorMocks.isNativePlatform = isNativePlatform
      firebaseMocks.state.emittedUser = {
        uid: "store-user",
        email: "pat@example.com",
      }
      render(() => (
        <AuthProvider>
          <SignOutButton />
        </AuthProvider>
      ))
      flush()
      await vi.dynamicImportSettled()

      expect(revenueCatMocks.initRevenueCatPurchases).toHaveBeenCalledTimes(
        calls
      )
    }
  )

  it("clears logout storage while preserving the selected dev API endpoint", async () => {
    localStorage.setItem("hasSeenTOS", "true")
    localStorage.setItem(
      DEV_API_BASE_LOCAL_STORAGE_KEY,
      "https://staging-api-4.heyditto.ai"
    )
    localStorage.setItem("transient-chat-state", "remove-me")
    // A sent sign-in link's address and names (DITTO-2680) must not outlive
    // the session on a shared computer.
    localStorage.setItem(
      "ditto.emailLinkSignIn.v1",
      JSON.stringify({ email: "pat@example.com", at: Date.now() })
    )

    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => {
      expect(localStorage.getItem("transient-chat-state")).toBeNull()
    })
    expect(localStorage.getItem("ditto.emailLinkSignIn.v1")).toBeNull()
    expect(localStorage.getItem("hasSeenTOS")).toBe("true")
    expect(localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    await waitFor(() => {
      expect(queryClientMocks.clearQueryCaches).toHaveBeenCalledTimes(1)
    })
  })

  it("clears a stored API endpoint on sign out where it may not be selected", async () => {
    vi.stubGlobal("location", {
      hostname: "v2.heyditto.ai",
      host: "v2.heyditto.ai",
      origin: "https://v2.heyditto.ai",
      protocol: "https:",
      href: "https://v2.heyditto.ai/",
      pathname: "/",
      search: "",
      hash: "",
    })
    try {
      localStorage.setItem("hasSeenTOS", "true")
      localStorage.setItem(
        DEV_API_BASE_LOCAL_STORAGE_KEY,
        "https://be-1-api.heyditto.ai"
      )
      render(() => (
        <AuthProvider>
          <SignOutButton />
        </AuthProvider>
      ))

      fireEvent.click(screen.getByRole("button", { name: "Sign out" }))

      await waitFor(() => {
        expect(localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)).toBeNull()
      })
      expect(localStorage.getItem("hasSeenTOS")).toBe("true")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("declares the signed-in account to the desktop shell and clears its link on sign out", async () => {
    const identity = {
      setActiveAccount: vi.fn(async () => ({ ok: true, value: {} })),
      signOut: vi.fn(async () => ({ ok: true, value: {} })),
    }
    const clearAuthSession = vi.fn(async () => ({ ok: true }))
    window.dittoDesktop = { identity, clearAuthSession } as never
    firebaseMocks.state.emittedUser = {
      uid: "user-desktop",
      email: "desktop@example.com",
      getIdToken: async () => "token",
    }
    firebaseMocks.state.sessions = [
      { id: "default", uid: "user-desktop", email: "desktop@example.com" },
    ]
    try {
      render(() => (
        <AuthProvider>
          <SignOutButton />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(identity.setActiveAccount).toHaveBeenCalledWith("user-desktop")
      )
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
      await waitFor(() =>
        expect(identity.signOut).toHaveBeenCalledWith("user-desktop")
      )
      // The link is cleared before the provider session is torn down.
      expect(identity.signOut.mock.invocationCallOrder[0]).toBeLessThan(
        clearAuthSession.mock.invocationCallOrder[0]
      )
    } finally {
      delete window.dittoDesktop
    }
  })

  it("signs out of all accounts and cleans up an active user not yet in the registry", async () => {
    scopeSurfaceDraft("code", "user-music", "")
    scopeSurfaceDraft("code", "user-unregistered", "music draft")
    const identity = {
      setActiveAccount: vi.fn(async () => ({ ok: true, value: {} })),
      signOut: vi.fn(async () => ({ ok: true, value: {} })),
    }
    const clearAuthSession = vi.fn(async () => ({ ok: true }))
    window.dittoDesktop = { identity, clearAuthSession } as never
    firebaseMocks.state.emittedUser = {
      uid: "user-unregistered",
      email: "new@example.com",
      getIdToken: async () => "token",
    }
    firebaseMocks.state.sessions = [
      { id: "music-session", uid: "user-music", email: "music@example.com" },
    ]
    try {
      render(() => (
        <AuthProvider>
          <SignOutAllButton />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(identity.setActiveAccount).toHaveBeenCalledWith(
          "user-unregistered"
        )
      )
      fireEvent.click(screen.getByRole("button", { name: "Sign out of all" }))
      await waitFor(() =>
        expect(queryClientMocks.clearQueryCaches).toHaveBeenCalled()
      )
      expect(firebaseMocks.removeAllAccountSessions).toHaveBeenCalledTimes(1)
      expect(identity.signOut).toHaveBeenCalledWith("user-music")
      expect(identity.signOut).toHaveBeenCalledWith("user-unregistered")
      expect(clearAuthSession).toHaveBeenCalled()
      expect(scopeSurfaceDraft("code", "user-music", "active draft").text).toBe(
        ""
      )
    } finally {
      delete window.dittoDesktop
    }
  })

  it("reports a rejected sign-out and keeps the account's links", async () => {
    const identity = {
      setActiveAccount: vi.fn(async () => ({ ok: true, value: {} })),
      signOut: vi.fn(async () => ({ ok: true, value: {} })),
    }
    window.dittoDesktop = {
      identity,
      clearAuthSession: vi.fn(async () => ({ ok: true })),
    } as never
    firebaseMocks.state.emittedUser = {
      uid: "user-work",
      email: "work@example.com",
      getIdToken: async () => "token",
    }
    firebaseMocks.state.sessions = [
      { id: "default", uid: "user-work", email: "work@example.com" },
    ]
    firebaseMocks.removeAccountSession.mockRejectedValueOnce(
      new Error("storage unavailable")
    )
    localStorage.setItem("transient-chat-state", "keep-me")
    let rejection: unknown
    function CatchingSignOut() {
      const auth = useAuth()
      return (
        <button
          onClick={() =>
            void auth.signOut().catch((err: unknown) => (rejection = err))
          }
        >
          Sign out
        </button>
      )
    }
    try {
      render(() => (
        <AuthProvider>
          <CatchingSignOut />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(identity.setActiveAccount).toHaveBeenCalledWith("user-work")
      )
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
      await waitFor(() => expect(rejection).toBeInstanceOf(Error))
      expect(toastMocks.error).toHaveBeenCalledWith(
        "Couldn't sign out. Please try again."
      )
      expect(identity.signOut).not.toHaveBeenCalled()
      expect(localStorage.getItem("transient-chat-state")).toBe("keep-me")
    } finally {
      delete window.dittoDesktop
    }
  })

  it("cleans up the accounts that did sign out when sign out of all partly fails", async () => {
    const identity = {
      setActiveAccount: vi.fn(async () => ({ ok: true, value: {} })),
      signOut: vi.fn(async () => ({ ok: true, value: {} })),
    }
    const clearAuthSession = vi.fn(async () => ({ ok: true }))
    window.dittoDesktop = { identity, clearAuthSession } as never
    firebaseMocks.state.emittedUser = {
      uid: "user-work",
      email: "work@example.com",
      getIdToken: async () => "token",
    }
    firebaseMocks.state.sessions = [
      { id: "default", uid: "user-work", email: "work@example.com" },
      { id: "music-session", uid: "user-music", email: "music@example.com" },
    ]
    // The active account signs out; the music account's sign-out fails.
    firebaseMocks.removeAllAccountSessions.mockImplementationOnce(async () => {
      firebaseMocks.state.sessions = firebaseMocks.state.sessions.filter(
        (session) => session.uid === "user-music"
      )
      firebaseMocks.auth.currentUser = null
      throw new Error("storage unavailable")
    })
    try {
      render(() => (
        <AuthProvider>
          <SignOutAllButton />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(identity.setActiveAccount).toHaveBeenCalledWith("user-work")
      )
      fireEvent.click(screen.getByRole("button", { name: "Sign out of all" }))
      await waitFor(() =>
        expect(identity.signOut).toHaveBeenCalledWith("user-work")
      )
      expect(identity.signOut).not.toHaveBeenCalledWith("user-music")
      expect(toastMocks.error).toHaveBeenCalledWith(
        "Couldn't sign out of all accounts. Please try again."
      )
      // The active account ended, so the desktop shell's session goes too.
      expect(clearAuthSession).toHaveBeenCalled()
      // Another account is still signed in, so its cached data stays.
      expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
    } finally {
      delete window.dittoDesktop
    }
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
    expect(notificationMocks.unregisterDevice).not.toHaveBeenCalled()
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
    expect(notificationMocks.unregisterDevice).toHaveBeenCalledWith(
      "test-device-id"
    )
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

  it("drops the previous account's not-yet-created thread target when switching (DITTO-2482)", async () => {
    const pending = await import("@/hooks/usePendingAgentThread")
    pending.startNewAgentThread({
      agentId: "agent-of-a",
      agentName: "A's agent",
    })
    render(() => (
      <AuthProvider>
        <AuthActionButtons />
      </AuthProvider>
    ))
    expect(pending.pendingAgentThread()?.agentId).toBe("agent-of-a")

    fireEvent.click(screen.getByRole("button", { name: "Switch account" }))

    await waitFor(() => {
      expect(screen.getByTestId("account-state-version")).toHaveTextContent("1")
    })
    expect(pending.pendingAgentThread()).toBeNull()
  })

  it.each([
    { removing: "another saved account", active: "account-2", kept: true },
    { removing: "the active account", active: "default", kept: false },
  ])(
    "keeps the pending thread target only when removing $removing leaves the active account in place",
    async ({ active, kept }) => {
      const pending = await import("@/hooks/usePendingAgentThread")
      firebaseMocks.state.activeAccountID = active
      try {
        pending.startNewAgentThread({
          agentId: "agent-of-active",
          agentName: "Active account's agent",
        })
        render(() => (
          <AuthProvider>
            <AuthActionButtons />
          </AuthProvider>
        ))

        fireEvent.click(screen.getByRole("button", { name: "Remove account" }))

        await waitFor(() => {
          expect(screen.getByTestId("account-state-version")).toHaveTextContent(
            "1"
          )
        })
        expect(firebaseMocks.removeAccountSession).toHaveBeenCalledWith(
          "default"
        )
        expect(pending.pendingAgentThread()?.agentId ?? null).toBe(
          kept ? "agent-of-active" : null
        )
      } finally {
        firebaseMocks.state.activeAccountID = "default"
        pending.clearPendingAgentThread()
      }
    }
  )

  it("forgets the wake word choice of the account that signs out, and no other", async () => {
    const wakeWord = await import("@/lib/wakeWord/preferences")
    const on = { enabled: true, sensitivity: "default" } as const
    firebaseMocks.state.emittedUser = { uid: "user-a", email: null }
    firebaseMocks.state.sessions = []
    render(() => (
      <AuthProvider>
        <CurrentAccount />
        <SignOutButton />
      </AuthProvider>
    ))
    await waitFor(() =>
      expect(screen.getByTestId("current-account")).toHaveTextContent("user-a")
    )
    wakeWord.setWakeWordPreference("user-a", on)
    wakeWord.setWakeWordPreference("user-b", on)
    flush()
    expect(wakeWord.wakeWordPreference("user-a")).toEqual(on)

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
    await waitFor(() =>
      expect(wakeWord.wakeWordPreference("user-a").enabled).toBe(false)
    )
    expect(
      JSON.parse(localStorage.getItem(wakeWord.WAKE_WORD_STORAGE_KEY) ?? "{}")
    ).toEqual({ accounts: { "user-b": on } })
  })

  it.each(["Remove account", "Sign out"])(
    "%s forgets what that account cached while another stays signed in",
    async (action) => {
      firebaseMocks.state.emittedUser = { uid: "user-a", email: null }
      firebaseMocks.state.sessions = [
        { id: "default", uid: "user-a", email: null },
        { id: "account-2", uid: "user-b", email: null },
      ]
      firebaseMocks.removeAccountSession.mockImplementationOnce(async () => {
        firebaseMocks.state.sessions = firebaseMocks.state.sessions.slice(1)
      })
      const stored = (uid: string) =>
        ["ditto:chat-socket:last-events:", "ditto:pending-message-deletes:"]
          .map((prefix) => localStorage.getItem(prefix + uid))
          .filter((value) => value !== null)
      for (const uid of ["user-a", "user-b"]) {
        localStorage.setItem(`ditto:chat-socket:last-events:${uid}`, "{}")
        localStorage.setItem(`ditto:pending-message-deletes:${uid}`, "[]")
      }
      render(() => (
        <AuthProvider>
          <CurrentAccount />
          <SignOutButton />
          <AuthActionButtons />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(
          "user-a"
        )
      )

      fireEvent.click(screen.getByRole("button", { name: action }))

      await waitFor(() =>
        expect(
          queryClientMocks.forgetAccountQueries
        ).toHaveBeenCalledExactlyOnceWith("user-a")
      )
      expect(stored("user-a")).toEqual([])
      expect(stored("user-b")).toHaveLength(2)
      expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
    }
  )

  describe("with two accounts on this device", () => {
    const draftKey = (uid: string) =>
      fileDraftKey({ uid, kgID: "", agentId: "main", artifactId: "f" })
    const chatsKey = (uid: string) => `ditto:v2-temporary-chats:${uid}`
    const payKey = (uid: string) => `ditto:tao-pending:${uid}`
    const slot = (uid: string) =>
      workbookSlot({ uid, kgID: "", artifactId: "sheet-1" })
    // The second account's id begins with the first's.
    const [LEAVING, STAYING] = ["user-a", "user-a2"]
    const SHARED = ["ditto:appearance", "ditto-device-id", `new-key:${STAYING}`]

    beforeEach(async () => {
      sessionStorage.clear()
      globalThis.indexedDB = new IDBFactory()
      firebaseMocks.state.emittedUser = { uid: LEAVING, email: null }
      firebaseMocks.state.sessions = [
        { id: "default", uid: LEAVING, email: null },
        { id: "account-2", uid: STAYING, email: null },
      ]
      firebaseMocks.removeAccountSession.mockImplementationOnce(async () => {
        firebaseMocks.state.sessions = firebaseMocks.state.sessions.slice(1)
      })
      for (const key of SHARED) localStorage.setItem(key, "x")
      for (const uid of [LEAVING, STAYING]) {
        for (const key of [draftKey(uid), chatsKey(uid), payKey(uid)])
          localStorage.setItem(key, "x")
        rememberPersonalPRThread(uid, "thread", {
          repository: "o/r",
          number: 1,
          title: "private",
        })
        await writeStoredWorkbook(
          slot(uid),
          { name: "QA.xlsx", dirty: true },
          openWorkbookSession()
        )
      }
      render(() => (
        <AuthProvider>
          <CurrentAccount />
          <SignOutButton />
          <SignOutAllButton />
          <AuthActionButtons />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent(LEAVING)
      )
    })

    const left = () =>
      waitFor(() =>
        expect(queryClientMocks.forgetAccountQueries).toHaveBeenCalledWith(
          LEAVING
        )
      )
    const expectStayingUntouched = async () => {
      for (const key of [draftKey, chatsKey, payKey])
        expect(localStorage.getItem(key(STAYING))).toBe("x")
      // The device's settings, and a key of theirs nobody registered.
      for (const key of SHARED) expect(localStorage.getItem(key)).toBe("x")
      expect(personalPRThreadSummary(STAYING, "thread")).toBeDefined()
      expect(await readStoredWorkbook(slot(STAYING))).toBeDefined()
    }

    it("removing one takes its private data and leaves the other's", async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove account" }))
      await left()
      flush()
      await vi.waitFor(async () =>
        expect(await readStoredWorkbook(slot(LEAVING))).toBeUndefined()
      )
      expect(localStorage.getItem(draftKey(LEAVING))).toBeNull()
      expect(localStorage.getItem(chatsKey(LEAVING))).toBeNull()
      expect(personalPRThreadSummary(LEAVING, "thread")).toBeUndefined()
      expect(sessionStorage.getItem("ditto:personal-pr-threads:v1")).toContain(
        STAYING
      )
      // Guards against paying twice; it says nothing private.
      expect(localStorage.getItem(payKey(LEAVING))).toBe("x")
      await expectStayingUntouched()
    })

    it("signing out of one leaves the other's work, and its own unsaved spreadsheets", async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
      await left()
      flush()
      expect(localStorage.getItem(draftKey(LEAVING))).toBeNull()
      expect(localStorage.getItem(payKey(LEAVING))).toBe("x")
      expect(personalPRThreadSummary(LEAVING, "thread")).toBeUndefined()
      expect(await readStoredWorkbook(slot(LEAVING))).toBeDefined()
      await expectStayingUntouched()
    })

    it("removing one that is not active leaves the active one alone", async () => {
      firebaseMocks.removeAccountSession.mockReset().mockResolvedValue()
      fireEvent.click(screen.getByRole("button", { name: "Remove other" }))
      await waitFor(() =>
        expect(queryClientMocks.forgetAccountQueries).toHaveBeenCalledWith(
          STAYING
        )
      )
      await vi.waitFor(async () =>
        expect(await readStoredWorkbook(slot(STAYING))).toBeUndefined()
      )
      flush()
      for (const key of [draftKey, chatsKey]) {
        expect(localStorage.getItem(key(STAYING))).toBeNull()
        expect(localStorage.getItem(key(LEAVING))).toBe("x")
      }
      expect(personalPRThreadSummary(STAYING, "thread")).toBeUndefined()
      expect(personalPRThreadSummary(LEAVING, "thread")).toBeDefined()
      expect(await readStoredWorkbook(slot(LEAVING))).toBeDefined()
      expect(screen.getByTestId("current-account")).toHaveTextContent(LEAVING)
    })

    it("waits for the spreadsheets, but not for storage that hangs", async () => {
      vi.mocked(mirrorRemove).mockClear()
      vi.spyOn(indexedDB, "open").mockReturnValue({} as IDBOpenDBRequest)
      fireEvent.click(screen.getByRole("button", { name: "Remove account" }))
      await left()
      expect(mirrorRemove).not.toHaveBeenCalled()
      await waitFor(() => expect(mirrorRemove).toHaveBeenCalledWith(LEAVING), {
        timeout: 4_500,
      })
    })

    it.each(["Sign out", "Sign out of all", "Remove account"])(
      "%s with nobody left clears drafts and settings, but not the guards",
      async (action) => {
        firebaseMocks.removeAccountSession.mockReset()
        const nobody = async () => {
          firebaseMocks.state.sessions = []
          firebaseMocks.auth.currentUser = null
        }
        const clearAuthSession = vi.fn(async () => ({ ok: true }))
        window.dittoDesktop = { clearAuthSession } as never
        firebaseMocks.removeAccountSession.mockImplementationOnce(nobody)
        firebaseMocks.removeAllAccountSessions.mockImplementationOnce(nobody)
        const receipt = `ditto:composer-confirmed:v1:${JSON.stringify([LEAVING, "main", "", false, "x"])}`
        localStorage.setItem(receipt, "x")
        fireEvent.click(screen.getByRole("button", { name: action }))
        await waitFor(() =>
          expect(localStorage.getItem("ditto:appearance")).toBeNull()
        )
        expect(localStorage.getItem(draftKey(LEAVING))).toBeNull()
        expect(localStorage.getItem(payKey(LEAVING))).toBe("x")
        expect(localStorage.getItem(receipt)).toBe("x")
        expect(queryClientMocks.clearQueryCaches).toHaveBeenCalled()
        await waitFor(() => expect(clearAuthSession).toHaveBeenCalledOnce())
        delete window.dittoDesktop
      }
    )

    it.each([
      ["", [{ id: "default", uid: "user-a", email: null }]],
      [", before it reached the account list", []],
    ])(
      "clears caches but no work or settings when the last session ends elsewhere%s",
      async (_when, sessions) => {
        firebaseMocks.state.sessions = sessions
        firebaseMocks.removeAccountSession
          .mockReset()
          .mockImplementationOnce(async () => {
            firebaseMocks.state.sessions = []
            firebaseMocks.auth.currentUser = null
          })
        const clearAuthSession = vi.fn(async () => ({ ok: true }))
        window.dittoDesktop = { clearAuthSession } as never
        await revalidateCredential(revokedUser(LEAVING))
        await waitFor(() =>
          expect(queryClientMocks.clearQueryCaches).toHaveBeenCalledOnce()
        )
        await waitFor(() => expect(mirrorRemove).toHaveBeenCalledWith(LEAVING))
        for (const key of [draftKey(LEAVING), payKey(LEAVING), ...SHARED])
          expect(localStorage.getItem(key)).toBe("x")
        // It would delete their scheduled posts.
        expect(clearAuthSession).not.toHaveBeenCalled()
        delete window.dittoDesktop
      }
    )

    it("keeps unsaved work when the session was ended elsewhere", async () => {
      await revalidateCredential(revokedUser(LEAVING))
      await left()
      flush()
      expect(localStorage.getItem(draftKey(LEAVING))).toBe("x")
      expect(localStorage.getItem(chatsKey(LEAVING))).toBe("x")
      expect(await readStoredWorkbook(slot(LEAVING))).toBeDefined()
      await expectStayingUntouched()
    })
  })

  it("forgets drafts when removing an active user not yet in the registry", async () => {
    firebaseMocks.state.emittedUser = { uid: "unregistered-removal" }
    firebaseMocks.state.sessions = []
    scopeSurfaceDraft("temporary", "unregistered-removal", "")
    render(() => (
      <AuthProvider>
        <CurrentAccount />
        <AuthActionButtons />
      </AuthProvider>
    ))
    await waitFor(() =>
      expect(screen.getByTestId("current-account")).toHaveTextContent(
        "unregistered-removal"
      )
    )
    fireEvent.click(screen.getByRole("button", { name: "Remove account" }))
    await waitFor(() =>
      expect(firebaseMocks.removeAccountSession).toHaveBeenCalled()
    )
    await waitFor(() =>
      expect(
        scopeSurfaceDraft("temporary", "unregistered-removal", "private draft")
          .text
      ).toBe("")
    )
  })

  it("waits for composition before resetting the active account during removal", async () => {
    let composing = true
    let finish!: () => void
    const remove = registerAccountTransitionParticipant({
      waitUntilReady: () =>
        composing
          ? new Promise<void>((resolve) => (finish = resolve))
          : Promise.resolve(),
      ready: () => !composing,
      isolate: () => () => {},
    })
    try {
      render(() => (
        <AuthProvider>
          <AuthActionButtons />
        </AuthProvider>
      ))
      fireEvent.click(screen.getByRole("button", { name: "Remove account" }))
      await waitFor(() => expect(finish).toBeTypeOf("function"))
      expect(screen.getByTestId("account-state-version")).toHaveTextContent("0")
      expect(firebaseMocks.removeAccountSession).not.toHaveBeenCalled()
      composing = false
      finish()
      await waitFor(() =>
        expect(firebaseMocks.removeAccountSession).toHaveBeenCalledWith(
          "default"
        )
      )
    } finally {
      remove()
    }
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

    // Nobody is left once it is done, so the device is cleared as on a sign-out.
    finishRemoval()
    await waitFor(() =>
      expect(queryClientMocks.clearQueryCaches).toHaveBeenCalledOnce()
    )
  })
})

describe("AuthProvider switching to a saved account", () => {
  const work = {
    id: "work-slot",
    uid: "work-uid",
    email: "work@example.com",
    displayName: "Work",
    photoURL: null,
    lastActiveAt: 1,
  }
  let outcome: Promise<unknown> | undefined

  function SwitchToWork() {
    const auth = useAuth()
    return (
      <button
        onClick={() => {
          outcome = auth.switchAccount(work.id).then(
            () => "switched",
            (err: unknown) => err
          )
        }}
      >
        Use work
      </button>
    )
  }

  const switchToWork = async () => {
    render(() => (
      <AuthProvider>
        <SwitchToWork />
      </AuthProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Use work" }))
    return outcome
  }

  beforeEach(() => {
    capacitorMocks.isNativePlatform = false
    firebaseMocks.state.emittedUser = null
    firebaseMocks.state.sessions = [work]
    localStorage.clear()
    vi.clearAllMocks()
    outcome = undefined
  })

  it("switches to a saved account whose session is still alive", async () => {
    firebaseMocks.restoreAccountSessionUser.mockResolvedValueOnce({
      uid: work.uid,
    })

    expect(await switchToWork()).toBe("switched")

    expect(firebaseMocks.restoreAccountSessionUser).toHaveBeenCalledWith(
      work.id
    )
    expect(sharedSessionMocks.requestHandoff).not.toHaveBeenCalled()
    expect(firebaseMocks.setActiveAccountSession).toHaveBeenCalledWith(work.id)
    expect(sharedSessionMocks.mirrorSwitch).toHaveBeenCalledWith(work.uid)
  })

  it("restores an ended session from the shared session before switching", async () => {
    sharedSessionMocks.requestHandoff.mockResolvedValueOnce("custom-token")
    firebaseMocks.hydrateAccountSession.mockImplementationOnce(async () => {
      // Registering the restored slot replaces the stale entry (same uid).
      const restored = { ...work, id: "restored-slot" }
      firebaseMocks.state.sessions = [restored]
      return restored
    })

    expect(await switchToWork()).toBe("switched")

    expect(sharedSessionMocks.requestHandoff).toHaveBeenCalledWith(work.uid)
    expect(firebaseMocks.hydrateAccountSession).toHaveBeenCalledWith(
      "custom-token"
    )
    expect(firebaseMocks.setActiveAccountSession).toHaveBeenCalledWith(
      "restored-slot"
    )
    expect(firebaseMocks.setActiveAccountSession).not.toHaveBeenCalledWith(
      work.id
    )
    expect(firebaseMocks.removeAccountSession).not.toHaveBeenCalled()
    expect(sharedSessionMocks.mirrorSwitch).toHaveBeenCalledWith(work.uid)
  })

  it("reports an ended session it cannot restore instead of activating an empty slot", async () => {
    const result = await switchToWork()

    expect(result).toBeInstanceOf(AccountSessionEndedError)
    expect((result as AccountSessionEndedError).account).toEqual(work)
    expect(firebaseMocks.setActiveAccountSession).not.toHaveBeenCalled()
    expect(sharedSessionMocks.mirrorSwitch).not.toHaveBeenCalled()
    // A null handoff can be the network, so the entry stays for a retry.
    expect(firebaseMocks.removeAccountSession).not.toHaveBeenCalled()
  })

  it("surfaces a failed shared-session restore as retryable and keeps the entry", async () => {
    const networkError = new Error("auth/network-request-failed")
    sharedSessionMocks.requestHandoff.mockResolvedValueOnce("custom-token")
    firebaseMocks.hydrateAccountSession.mockRejectedValueOnce(networkError)

    const result = await switchToWork()

    expect(result).toBe(networkError)
    expect(result).not.toBeInstanceOf(AccountSessionEndedError)
    expect(firebaseMocks.removeAccountSession).not.toHaveBeenCalled()
    expect(firebaseMocks.setActiveAccountSession).not.toHaveBeenCalled()
  })
})

describe("AuthProvider email drift", () => {
  beforeEach(() => {
    capacitorMocks.isNativePlatform = false
    firebaseMocks.state.emittedUser = null
    firebaseMocks.state.sessions = []
    localStorage.clear()
    vi.clearAllMocks()
  })

  const signedInWith = (email: string | null) => {
    const getIdToken = vi.fn(async () => "token")
    firebaseMocks.state.emittedUser = {
      uid: "user-123",
      email,
      photoURL: null,
      getIdToken,
    }
    return getIdToken
  }

  const renderProvider = () =>
    render(() => (
      <AuthProvider>
        <span data-testid="ready">ready</span>
      </AuthProvider>
    ))

  it("refreshes the token and profile when the stored address no longer matches", async () => {
    // An email change is completed out of band, so this mismatch is the only
    // signal the app gets that it happened.
    firebaseMocks.state.sessions = [{ id: "default", email: "old@example.com" }]
    const getIdToken = signedInWith("new@example.com")

    renderProvider()

    await waitFor(() => {
      expect(getIdToken).toHaveBeenCalledWith(true)
    })
    await waitFor(() => {
      expect(queryClientMocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["user", "user-123"],
      })
    })
  })

  it("leaves an unchanged address alone", async () => {
    firebaseMocks.state.sessions = [
      { id: "default", email: "same@example.com" },
    ]
    const getIdToken = signedInWith("same@example.com")

    renderProvider()

    await screen.findByTestId("ready")
    await Promise.resolve()
    expect(getIdToken).not.toHaveBeenCalledWith(true)
    expect(queryClientMocks.invalidateQueries).not.toHaveBeenCalled()
  })

  it("does not fire on a first sign-in, when nothing was stored yet", async () => {
    firebaseMocks.state.sessions = []
    const getIdToken = signedInWith("first@example.com")

    renderProvider()

    await screen.findByTestId("ready")
    await Promise.resolve()
    expect(getIdToken).not.toHaveBeenCalledWith(true)
    expect(queryClientMocks.invalidateQueries).not.toHaveBeenCalled()
  })

  it("keeps other accounts' cached profiles untouched", async () => {
    firebaseMocks.state.sessions = [
      { id: "default", email: "old@example.com" },
      { id: "account-2", email: "other@example.com" },
    ]
    signedInWith("new@example.com")

    renderProvider()

    await waitFor(() => {
      expect(queryClientMocks.invalidateQueries).toHaveBeenCalledOnce()
    })
    // Scoped to the active uid, never a global cache clear.
    expect(queryClientMocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["user", "user-123"],
    })
    expect(queryClientMocks.clearQueryCaches).not.toHaveBeenCalled()
  })

  it("refreshes the token and profile when a wallet-only account adds its first email", async () => {
    firebaseMocks.state.sessions = [
      { id: "default", uid: "user-123", email: null },
    ]
    const getIdToken = signedInWith("wallet-added@example.com")

    renderProvider()

    await waitFor(() => {
      expect(getIdToken).toHaveBeenCalledWith(true)
    })
    await waitFor(() => {
      expect(queryClientMocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["user", "user-123"],
      })
    })
  })
})

// ============================================================================
// A password change on another device revokes this browser's credential.
// Firebase already does that part; what the app owes the user is to stop
// rendering a signed-in shell over an account it can no longer reach.
// ============================================================================

function revokedUser(uid: string) {
  return {
    uid,
    getIdToken: vi.fn(async () => {
      throw Object.assign(new Error("token revoked"), {
        code: "auth/user-token-expired",
      })
    }),
  } as unknown as Parameters<typeof revalidateCredential>[0]
}

describe("AuthProvider revoked credentials", () => {
  beforeEach(() => {
    capacitorMocks.isNativePlatform = false
    firebaseMocks.state.emittedUser = null
    firebaseMocks.state.sessions = []
    localStorage.clear()
    vi.clearAllMocks()
  })

  it("signs out the account whose credential Firebase revoked", async () => {
    firebaseMocks.state.sessions = [
      { id: "account-1", uid: "uid-1", email: "one@example.com" },
      { id: "account-2", uid: "uid-2", email: "two@example.com" },
    ]

    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))

    await revalidateCredential(revokedUser("uid-2"))

    await waitFor(() => {
      expect(firebaseMocks.removeAccountSession).toHaveBeenCalledWith(
        "account-2"
      )
    })
  })

  describe.each(["native", "installed web app", "web"])("on %s", (platform) => {
    it.each([
      ["listed", [{ id: "default", uid: "uid-1", email: null }]],
      ["not listed yet", []],
    ])(
      "signs out once, however often the server refuses (%s)",
      async (_listed, sessions) => {
        // The cached token still works here, and the server refuses it.
        const revoked = {
          ...(revokedUser("uid-1") as object),
          uid: "uid-1",
          email: null,
          getIdToken: async (force?: boolean) => {
            if (!force) return "cached"
            throw Object.assign(new Error("token revoked"), {
              code: "auth/user-token-expired",
            })
          },
        } as unknown as User
        capacitorMocks.isNativePlatform = platform === "native"
        webPushMocks.supported = platform === "installed web app"
        const { unregisterNativeNotificationDevice } = await vi.importActual<
          typeof import("@/api/nativeNotifications")
        >("@/api/nativeNotifications")
        notificationMocks.unregisterDevice.mockImplementation((async (
          id: string
        ) => unregisterNativeNotificationDevice(id)) as never)
        let calls = 0
        vi.stubGlobal(
          "fetch",
          vi.fn(async () =>
            // Stops a runaway loop so that the test can report it.
            ++calls > 20
              ? Response.json({})
              : new Response("{}", { status: 401 })
          )
        )
        firebaseMocks.state.emittedUser = revoked as never
        firebaseMocks.state.sessions = sessions
        firebaseMocks.removeAccountSession.mockImplementationOnce(async () => {
          firebaseMocks.state.sessions = []
          firebaseMocks.auth.currentUser = null
        })
        // The keyboard is composing when it happens.
        let composing = false
        const notWaiting = () => {}
        let finish = notWaiting
        const done = registerAccountTransitionParticipant({
          waitUntilReady: () =>
            composing
              ? new Promise<void>((resolve) => (finish = resolve))
              : Promise.resolve(),
          ready: () => !composing,
          isolate: () => () => {},
        })
        try {
          render(() => (
            <AuthProvider>
              <CurrentAccount />
            </AuthProvider>
          ))
          await waitFor(() =>
            expect(screen.getByTestId("current-account")).toHaveTextContent(
              "uid-1"
            )
          )
          composing = true
          const refused = () =>
            fetchWithDittoHeadersForUser(revoked, () => "/api/x")
          await Promise.all([refused(), refused(), refused()])
          await revalidateCredential(revoked)
          // More of them, while it waits for the keyboard.
          for (let more = 0; more < 2; more++) {
            await refused()
            await revalidateCredential(revoked)
          }
          await waitFor(() => expect(finish).not.toBe(notWaiting))
          composing = false
          finish()
          await waitFor(() =>
            expect(firebaseMocks.removeAccountSession).toHaveBeenCalledOnce()
          )
          // Its last step.
          await waitFor(() =>
            expect(mirrorRemove).toHaveBeenCalledWith("uid-1")
          )
          expect(firebaseMocks.removeAccountSession).toHaveBeenCalledOnce()
          expect(toastMocks.error).toHaveBeenCalledOnce()
          // Only the five requests above: none with the dead credential after.
          expect(calls).toBe(5)
        } finally {
          done()
          vi.unstubAllGlobals()
          webPushMocks.supported = false
          notificationMocks.unregisterDevice.mockReset()
          notificationMocks.unregisterDevice.mockResolvedValue(undefined)
        }
      }
    )
  })

  it("finishes when Firebase clears the user while it waits", async () => {
    firebaseMocks.state.emittedUser = { uid: "uid-1", email: null }
    firebaseMocks.state.sessions = [
      { id: "default", uid: "uid-1", email: null },
    ]
    const notWaiting = () => {}
    let finish = notWaiting
    let composing = false
    const done = registerAccountTransitionParticipant({
      waitUntilReady: () =>
        composing
          ? new Promise<void>((resolve) => (finish = resolve))
          : Promise.resolve(),
      ready: () => !composing,
      isolate: () => () => {},
    })
    try {
      render(() => (
        <AuthProvider>
          <CurrentAccount />
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("current-account")).toHaveTextContent("uid-1")
      )
      composing = true
      await revalidateCredential(revokedUser("uid-1"))
      await waitFor(() => expect(finish).not.toBe(notWaiting))
      firebaseMocks.auth.currentUser = null
      composing = false
      finish()
      await waitFor(() =>
        expect(firebaseMocks.removeAccountSession).toHaveBeenCalledWith(
          "default"
        )
      )
    } finally {
      done()
    }
  })

  it("clears cached data after removing the last revoked account", async () => {
    firebaseMocks.state.sessions = [
      { id: "default", uid: "uid-1", email: "one@example.com" },
    ]
    firebaseMocks.removeAccountSession.mockImplementationOnce(async () => {
      firebaseMocks.state.sessions = []
    })
    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))
    await revalidateCredential(revokedUser("uid-1"))
    await waitFor(() => {
      expect(queryClientMocks.clearQueryCaches).toHaveBeenCalledOnce()
    })
  })

  it("leaves other signed-in accounts alone", async () => {
    firebaseMocks.state.sessions = [
      { id: "account-1", uid: "uid-1", email: "one@example.com" },
    ]

    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))

    await revalidateCredential(revokedUser("uid-unknown"))

    expect(firebaseMocks.removeAccountSession).not.toHaveBeenCalled()
  })
})

describe("AuthProvider shared roster enrollment", () => {
  // Accounts the app holds that the shared cookie roster does not list yet.
  const held = ["uid-a", "uid-b", "uid-c", "uid-d"].map((uid) => ({
    accountID: `slot-${uid}`,
    user: { uid },
  }))
  const emptyRoster: SharedSession = {
    userID: "",
    email: "",
    emailVerified: false,
    accounts: [],
  }

  const loadApp = async () => {
    render(() => (
      <AuthProvider>
        <span>ready</span>
      </AuthProvider>
    ))
    // An enroll that succeeded re-reads the roster once the loop is done.
    await waitFor(() => {
      expect(sharedSessionMocks.readSharedSession).toHaveBeenCalledTimes(2)
    })
  }

  const enrolledUIDs = () =>
    sharedSessionMocks.enrollAccount.mock.calls.map(
      ([user]) => (user as { uid: string }).uid
    )

  beforeEach(() => {
    capacitorMocks.isNativePlatform = false
    firebaseMocks.state.emittedUser = null
    firebaseMocks.state.sessions = []
    localStorage.clear()
    vi.clearAllMocks()
    sharedSessionMocks.supported = true
    firebaseMocks.listSignedInUsers.mockResolvedValue(held)
    sharedSessionMocks.readSharedSession.mockResolvedValue(emptyRoster)
    sharedSessionMocks.enrollAccount.mockReset()
  })

  afterEach(() => {
    sharedSessionMocks.supported = false
    firebaseMocks.listSignedInUsers.mockResolvedValue([])
    sharedSessionMocks.readSharedSession.mockResolvedValue(null)
    sharedSessionMocks.enrollAccount.mockReset()
    sharedSessionMocks.enrollAccount.mockResolvedValue("failed")
  })

  it.each([
    ["a never-used browser adopts", "default", true],
    [
      "an emptied slot after Log out stays signed into none",
      "ditto-account-fresh",
      false,
    ],
  ])("shared roster account: %s", async (_label, activeSlot, adopts) => {
    firebaseMocks.state.activeAccountID = activeSlot
    firebaseMocks.listSignedInUsers.mockResolvedValue([])
    sharedSessionMocks.readSharedSession.mockResolvedValue({
      ...emptyRoster,
      accounts: [{ userID: "uid-shared" }],
    } as SharedSession)
    sharedSessionMocks.requestHandoff.mockResolvedValueOnce("custom-token")
    firebaseMocks.hydrateAccountSession.mockResolvedValueOnce({
      id: "slot-shared",
    })
    try {
      render(() => (
        <AuthProvider>
          <span>ready</span>
        </AuthProvider>
      ))
      await waitFor(() =>
        expect(firebaseMocks.hydrateAccountSession).toHaveBeenCalledWith(
          "custom-token"
        )
      )
      // Let the hydrate pass finish before asserting nothing was adopted.
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (adopts) {
        await waitFor(() =>
          expect(firebaseMocks.setActiveAccountSession).toHaveBeenCalledWith(
            "slot-shared"
          )
        )
      } else {
        expect(firebaseMocks.setActiveAccountSession).not.toHaveBeenCalled()
      }
    } finally {
      firebaseMocks.state.activeAccountID = "default"
    }
  })

  it("stops enrolling at the first roster-full answer", async () => {
    // The backend answers 409 once this browser's roster is at its cap; every
    // later account would be refused too, so none of them is even asked.
    sharedSessionMocks.enrollAccount
      .mockResolvedValueOnce("enrolled")
      .mockResolvedValue("rosterFull")

    await loadApp()

    expect(enrolledUIDs()).toEqual(["uid-a", "uid-b"])
  })

  it("stops enrolling once a request gets no answer", async () => {
    // Offline, or a jar the edge already refuses: the next account's request
    // would carry the same cookies to the same place.
    sharedSessionMocks.enrollAccount
      .mockResolvedValueOnce("enrolled")
      .mockResolvedValue("unreachable")

    await loadApp()

    expect(enrolledUIDs()).toEqual(["uid-a", "uid-b"])
  })

  it("stops enrolling at a refusal that is not about the account", async () => {
    // A 403, 429, readable 431 or 5xx would be the next account's answer too.
    sharedSessionMocks.enrollAccount
      .mockResolvedValueOnce("enrolled")
      .mockResolvedValue("refused")

    await loadApp()

    expect(enrolledUIDs()).toEqual(["uid-a", "uid-b"])
  })

  it("keeps enrolling past an account that fails for its own reasons", async () => {
    // A revoked token says nothing about the roster's room.
    sharedSessionMocks.enrollAccount
      .mockResolvedValueOnce("failed")
      .mockResolvedValue("enrolled")

    await loadApp()

    expect(enrolledUIDs()).toEqual(["uid-a", "uid-b", "uid-c", "uid-d"])
  })

  it("does not enroll against a roster it could not read", async () => {
    // Accounts already in the roster are indistinguishable from new ones
    // here, and enrolling one again re-mints its cookie.
    sharedSessionMocks.readSharedSession.mockResolvedValue(null)
    sharedSessionMocks.enrollAccount.mockResolvedValue("enrolled")

    render(() => (
      <AuthProvider>
        <span>ready</span>
      </AuthProvider>
    ))
    await waitFor(() => {
      expect(sharedSessionMocks.readSharedSession).toHaveBeenCalled()
    })
    // Let the rest of the load-time reconciliation run.
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(enrolledUIDs()).toEqual([])
  })
})

describe("refreshUser", () => {
  beforeEach(() => {
    firebaseMocks.state.emittedUser = {
      uid: "user-1",
      email: "pat@example.com",
      emailVerified: false,
    }
    firebaseMocks.state.sessions = []
    vi.clearAllMocks()
  })

  it("re-publishes the same Firebase User reference when emailVerified flips to true in place", async () => {
    function VerificationProbe() {
      const auth = useAuth()
      return (
        <div>
          <span data-testid="verified">
            {String(auth.user()?.emailVerified ?? false)}
          </span>
          <button type="button" onClick={() => auth.refreshUser()}>
            Refresh
          </button>
        </div>
      )
    }

    render(() => (
      <AuthProvider>
        <VerificationProbe />
      </AuthProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("verified")).toHaveTextContent("false")
    )

    // Firebase mutates the same User object during reload() without firing
    // onAuthStateChanged.
    firebaseMocks.auth.currentUser!.emailVerified = true
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }))

    await waitFor(() =>
      expect(screen.getByTestId("verified")).toHaveTextContent("true")
    )
  })

  it("does not bypass a held cross-account transition when currentUser switches UIDs", async () => {
    let composing = true
    let finish!: () => void
    let remove = () => {}
    let auth!: ReturnType<typeof useAuth>

    function PrincipalProbe() {
      auth = useAuth()
      return <span data-testid="uid">{auth.user()?.uid ?? "none"}</span>
    }

    try {
      render(() => (
        <AuthProvider>
          <PrincipalProbe />
        </AuthProvider>
      ))

      await waitFor(() =>
        expect(screen.getByTestId("uid")).toHaveTextContent("user-1")
      )

      remove = registerAccountTransitionParticipant({
        waitUntilReady: () =>
          composing
            ? new Promise<void>((resolve) => (finish = resolve))
            : Promise.resolve(),
        ready: () => !composing,
        isolate: () => () => {},
      })

      const nextUser = {
        uid: "user-2",
        email: "other@example.com",
        emailVerified: true,
      }
      firebaseMocks.auth.currentUser = nextUser
      firebaseMocks.state.observer!(nextUser)

      await waitFor(() => expect(auth.isCurrentPrincipal()).toBe(false))
      expect(screen.getByTestId("uid")).toHaveTextContent("user-1")

      // Calling refreshUser while the transition is held must not publish user-2
      // or overwrite the active session before the observer's guarded path runs.
      firebaseMocks.syncActiveAccountSession.mockClear()
      auth.refreshUser()
      await Promise.resolve()

      expect(screen.getByTestId("uid")).toHaveTextContent("user-1")
      expect(firebaseMocks.syncActiveAccountSession).not.toHaveBeenCalled()

      // Sign-out (null) is also left to the observer's guarded path.
      firebaseMocks.auth.currentUser = null
      auth.refreshUser()
      await Promise.resolve()

      expect(screen.getByTestId("uid")).toHaveTextContent("user-1")

      firebaseMocks.auth.currentUser = nextUser
      composing = false
      finish()
      await waitFor(() =>
        expect(screen.getByTestId("uid")).toHaveTextContent("user-2")
      )
    } finally {
      remove()
    }
  })

  it("reconciles an in-place email change during refreshUser", async () => {
    const getIdToken = vi.fn(async () => "fresh-token")
    firebaseMocks.state.sessions = [{ id: "default", email: "old@example.com" }]
    firebaseMocks.state.emittedUser = {
      uid: "user-1",
      email: "old@example.com",
      emailVerified: true,
      getIdToken,
    }

    let auth!: ReturnType<typeof useAuth>
    function EmailProbe() {
      auth = useAuth()
      return <span data-testid="email">{auth.user()?.email ?? ""}</span>
    }

    render(() => (
      <AuthProvider>
        <EmailProbe />
      </AuthProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("email")).toHaveTextContent("old@example.com")
    )
    getIdToken.mockClear()
    queryClientMocks.invalidateQueries.mockClear()

    // Unchanged email does not trigger reconciliation.
    auth.refreshUser()
    await Promise.resolve()
    expect(getIdToken).not.toHaveBeenCalledWith(true)
    expect(queryClientMocks.invalidateQueries).not.toHaveBeenCalled()

    // In-place reload updating email triggers forced token refresh & profile invalidation.
    firebaseMocks.auth.currentUser!.email = "new@example.com"
    auth.refreshUser()

    await waitFor(() =>
      expect(screen.getByTestId("email")).toHaveTextContent("new@example.com")
    )
    await waitFor(() => expect(getIdToken).toHaveBeenCalledWith(true))
    await waitFor(() =>
      expect(queryClientMocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["user", "user-1"],
      })
    )
  })

  it("re-publishes in-place displayName and photoURL profile changes on refreshUser", async () => {
    firebaseMocks.state.emittedUser = {
      uid: "user-1",
      email: "pat@example.com",
      emailVerified: true,
      displayName: "Pat Old",
      photoURL: "https://example.com/old.png",
    }

    let auth!: ReturnType<typeof useAuth>
    function ProfileProbe() {
      auth = useAuth()
      return (
        <div>
          <span data-testid="name">{auth.user()?.displayName ?? ""}</span>
          <span data-testid="photo">{auth.user()?.photoURL ?? ""}</span>
        </div>
      )
    }

    render(() => (
      <AuthProvider>
        <ProfileProbe />
      </AuthProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("name")).toHaveTextContent("Pat Old")
    )

    firebaseMocks.auth.currentUser!.displayName = "Pat New"
    firebaseMocks.auth.currentUser!.photoURL = "https://example.com/new.png"
    auth.refreshUser()

    await waitFor(() =>
      expect(screen.getByTestId("name")).toHaveTextContent("Pat New")
    )
    expect(screen.getByTestId("photo")).toHaveTextContent(
      "https://example.com/new.png"
    )
  })

  it("does not overwrite a newly active slot or reconcile its email when slot UID disagrees", async () => {
    const getIdToken = vi.fn(async () => "fresh-token")
    firebaseMocks.state.activeAccountID = "slot-1"
    firebaseMocks.state.sessions = [
      { id: "slot-1", uid: "user-1", email: "user1@example.com" },
      { id: "slot-2", uid: "user-2", email: "user2@example.com" },
    ]
    firebaseMocks.state.emittedUser = {
      uid: "user-1",
      email: "user1@example.com",
      emailVerified: true,
      getIdToken,
    }

    let auth!: ReturnType<typeof useAuth>
    function SlotProbe() {
      auth = useAuth()
      return <span data-testid="uid">{auth.user()?.uid ?? ""}</span>
    }

    render(() => (
      <AuthProvider>
        <SlotProbe />
      </AuthProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("uid")).toHaveTextContent("user-1")
    )
    firebaseMocks.syncActiveAccountSession.mockClear()
    getIdToken.mockClear()
    queryClientMocks.invalidateQueries.mockClear()

    // Active slot switched to slot-2 (owned by user-2) before auth publication
    // caught up; refreshUser must not write user-1 into slot-2 or reconcile
    // against user2@example.com.
    firebaseMocks.state.activeAccountID = "slot-2"
    auth.refreshUser()
    await Promise.resolve()

    expect(firebaseMocks.syncActiveAccountSession).not.toHaveBeenCalled()
    expect(getIdToken).not.toHaveBeenCalledWith(true)
    expect(queryClientMocks.invalidateQueries).not.toHaveBeenCalled()
  })

  it("reconciles profile when a stored email is removed on refreshUser", async () => {
    const getIdToken = vi.fn(async () => "fresh-token")
    firebaseMocks.state.activeAccountID = "slot-1"
    firebaseMocks.state.sessions = [
      { id: "slot-1", uid: "user-1", email: "user1@example.com" },
    ]
    firebaseMocks.state.emittedUser = {
      uid: "user-1",
      email: "user1@example.com",
      emailVerified: true,
      getIdToken,
    }

    let auth!: ReturnType<typeof useAuth>
    function EmailProbe() {
      auth = useAuth()
      return <span data-testid="uid">{auth.user()?.uid ?? ""}</span>
    }

    render(() => (
      <AuthProvider>
        <EmailProbe />
      </AuthProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("uid")).toHaveTextContent("user-1")
    )
    getIdToken.mockClear()
    queryClientMocks.invalidateQueries.mockClear()

    firebaseMocks.auth.currentUser!.email = null
    auth.refreshUser()

    await waitFor(() => expect(getIdToken).toHaveBeenCalledWith(true))
    expect(queryClientMocks.invalidateQueries).toHaveBeenCalled()
  })
})
