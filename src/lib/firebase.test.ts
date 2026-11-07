import { beforeEach, describe, expect, it, vi } from "vitest"

const ACCOUNT_SESSIONS_STORAGE_KEY = "ditto.auth.accounts.v1"
const ACTIVE_ACCOUNT_STORAGE_KEY = "ditto.auth.activeAccount.v1"

interface TestAccountSession {
  id: string
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  lastActiveAt: number
}

const firebaseMocks = vi.hoisted(() => {
  type MockApp = { name: string }
  type MockAuth = {
    app: MockApp
    currentUser: unknown
    signOut: ReturnType<typeof vi.fn>
    onAuthStateChanged: ReturnType<typeof vi.fn>
    authStateReady: ReturnType<typeof vi.fn>
  }

  const apps = new Map<string, MockApp>()
  const auths = new Map<string, MockAuth>()

  const getOrCreateApp = (name = "[DEFAULT]") => {
    let app = apps.get(name)
    if (!app) {
      app = { name }
      apps.set(name, app)
    }
    return app
  }

  const getOrCreateAuth = (app: MockApp) => {
    let auth = auths.get(app.name)
    if (!auth) {
      auth = {
        app,
        currentUser: null,
        signOut: vi.fn(async () => {
          auth!.currentUser = null
        }),
        onAuthStateChanged: vi.fn(() => vi.fn()),
        authStateReady: vi.fn(async () => {}),
      }
      auths.set(app.name, auth)
    }
    return auth
  }

  return {
    apps,
    auths,
    getOrCreateApp,
    getOrCreateAuth,
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => false,
  },
}))

vi.mock("firebase/app", () => ({
  getApps: () => Array.from(firebaseMocks.apps.values()),
  initializeApp: (_config: unknown, name?: string) =>
    firebaseMocks.getOrCreateApp(name),
}))

vi.mock("firebase/auth", () => ({
  browserLocalPersistence: {},
  getAuth: (app: { name: string }) => firebaseMocks.getOrCreateAuth(app),
  initializeAuth: (app: { name: string }) => firebaseMocks.getOrCreateAuth(app),
}))

vi.unmock("@/lib/firebase")

function account(
  overrides: Partial<TestAccountSession> &
    Pick<TestAccountSession, "id" | "uid">
): TestAccountSession {
  return {
    email: `${overrides.uid}@example.com`,
    displayName: null,
    photoURL: null,
    lastActiveAt: 1,
    ...overrides,
  }
}

async function importFreshFirebaseModule() {
  vi.resetModules()
  return import("./firebase")
}

describe("Firebase account session registry", () => {
  beforeEach(() => {
    localStorage.clear()
    firebaseMocks.apps.clear()
    firebaseMocks.auths.clear()
  })

  it("lists one switcher account per Ditto user id, preferring the active duplicate", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "github-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({
          id: "github-session",
          uid: "peyton",
          email: "peyton@omniaura.ai",
          displayName: "Peyton Spencer",
          lastActiveAt: 1,
        }),
        account({
          id: "gmail-session",
          uid: "music",
          email: "peytoncreatesmusic@gmail.com",
          lastActiveAt: 2,
        }),
        account({
          id: "google-session",
          uid: "peyton",
          email: "peyton@omniaura.ai",
          displayName: "Peyton Spencer",
          lastActiveAt: 3,
        }),
      ])
    )

    const { listAccountSessions } = await importFreshFirebaseModule()

    expect(listAccountSessions().map((stored) => stored.id)).toEqual([
      "github-session",
      "gmail-session",
    ])
  })

  it("merges linked-provider sign-ins into the current account session", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "google-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({
          id: "github-session",
          uid: "peyton",
          email: "peyton@omniaura.ai",
        }),
        account({
          id: "gmail-session",
          uid: "music",
          email: "peytoncreatesmusic@gmail.com",
        }),
      ])
    )

    const { listAccountSessions, syncActiveAccountSession } =
      await importFreshFirebaseModule()

    syncActiveAccountSession(
      {
        uid: "peyton",
        email: "peyton@omniaura.ai",
        displayName: "Peyton Spencer",
        photoURL: null,
      } as never,
      "google-session"
    )

    expect(listAccountSessions().map((stored) => stored.id)).toEqual([
      "google-session",
      "gmail-session",
    ])

    const persisted = JSON.parse(
      localStorage.getItem(ACCOUNT_SESSIONS_STORAGE_KEY) ?? "[]"
    ) as TestAccountSession[]
    expect(persisted.map((stored) => stored.id)).toEqual([
      "google-session",
      "gmail-session",
    ])
  })

  it("removes all duplicate local sessions for the same Ditto user id", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "google-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({ id: "github-session", uid: "peyton" }),
        account({ id: "google-session", uid: "peyton" }),
        account({ id: "gmail-session", uid: "music" }),
      ])
    )

    const { listAccountSessions, removeAccountSession } =
      await importFreshFirebaseModule()

    await removeAccountSession("google-session")

    expect(listAccountSessions().map((stored) => stored.id)).toEqual([
      "gmail-session",
    ])
  })

  it("leaves two other sessions available without activating either after logout", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "work-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({ id: "work-session", uid: "work", lastActiveAt: 5 }),
        account({ id: "stale-session", uid: "stale", lastActiveAt: 10 }),
        account({ id: "music-session", uid: "music", lastActiveAt: 1 }),
      ])
    )

    const {
      getActiveAccountID,
      getActiveAuth,
      listAccountSessions,
      onActiveAuthChanged,
      removeAccountSession,
    } = await importFreshFirebaseModule()

    firebaseMocks.getOrCreateAuth(
      firebaseMocks.getOrCreateApp("work-session")
    ).currentUser = { uid: "work" }
    firebaseMocks.getOrCreateAuth(
      firebaseMocks.getOrCreateApp("music-session")
    ).currentUser = { uid: "music" }

    const activeAuthChanges: string[] = []
    const unsubscribe = onActiveAuthChanged((nextAuth) => {
      activeAuthChanges.push(nextAuth.app.name)
    })

    await removeAccountSession("work-session")
    unsubscribe()

    expect(getActiveAccountID()).not.toBe("music-session")
    // A fresh slot, never the default one shared-roster hydration may adopt.
    expect(getActiveAccountID()).toMatch(/^ditto-account-/)
    expect(getActiveAuth().currentUser).toBeNull()
    expect(localStorage.getItem(ACTIVE_ACCOUNT_STORAGE_KEY)).toBe(
      getActiveAccountID()
    )
    expect(listAccountSessions().map((stored) => stored.id)).toEqual([
      "stale-session",
      "music-session",
    ])
    expect(activeAuthChanges).toEqual([getActiveAccountID()])
  })

  it("leaves the default slot for a fresh one on logout", async () => {
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([account({ id: "default", uid: "first" })])
    )
    const firebase = await importFreshFirebaseModule()
    expect(firebase.getActiveAccountID()).toBe(firebase.DEFAULT_ACCOUNT_ID)
    firebaseMocks.getOrCreateAuth(firebaseMocks.getOrCreateApp()).currentUser =
      { uid: "first" }
    await firebase.removeAccountSession("default")
    expect(firebase.getActiveAccountID()).toMatch(/^ditto-account-/)
    const reloaded = await importFreshFirebaseModule()
    expect(reloaded.getActiveAccountID()).toMatch(/^ditto-account-/)
  })

  it("signs out all three accounts and keeps the empty slot on reload", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "work-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({ id: "work-session", uid: "work" }),
        account({ id: "music-session", uid: "music" }),
        account({ id: "personal-session", uid: "personal" }),
      ])
    )
    const firebase = await importFreshFirebaseModule()
    for (const id of ["work-session", "music-session", "personal-session"]) {
      firebaseMocks.getOrCreateAuth(
        firebaseMocks.getOrCreateApp(id)
      ).currentUser = { uid: id }
    }
    await firebase.removeAllAccountSessions()
    expect(firebase.listAccountSessions()).toEqual([])
    expect(firebase.getActiveAccountID()).toMatch(/^ditto-account-/)
    expect(firebase.getActiveAuth().currentUser).toBeNull()
    const reloaded = await importFreshFirebaseModule()
    expect(reloaded.listAccountSessions()).toEqual([])
    expect(reloaded.getActiveAuth().currentUser).toBeNull()
  })

  it("reconciles the accounts that did sign out when one sign-out of all fails", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "work-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({ id: "work-session", uid: "work" }),
        account({ id: "music-session", uid: "music" }),
        account({ id: "personal-session", uid: "personal" }),
      ])
    )
    const firebase = await importFreshFirebaseModule()
    const auths = Object.fromEntries(
      ["work-session", "music-session", "personal-session"].map((id) => {
        const slot = firebaseMocks.getOrCreateAuth(
          firebaseMocks.getOrCreateApp(id)
        )
        slot.currentUser = { uid: id }
        return [id, slot]
      })
    )
    auths["music-session"].signOut.mockRejectedValueOnce(
      new Error("storage unavailable")
    )

    await expect(firebase.removeAllAccountSessions()).rejects.toThrow(
      "storage unavailable"
    )

    // Accounts after the failure were still signed out.
    expect(auths["personal-session"].currentUser).toBeNull()
    // Only the account that is still signed in stays listed.
    expect(firebase.listAccountSessions().map((stored) => stored.id)).toEqual([
      "music-session",
    ])
    // The signed-out active account is not left selected, and nothing else is
    // silently adopted.
    expect(firebase.getActiveAccountID()).not.toBe("work-session")
    expect(firebase.getActiveAccountID()).not.toBe("music-session")
    expect(firebase.getActiveAuth().currentUser).toBeNull()
  })

  it("keeps the account selected when Firebase rejects sign-out", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "work-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({ id: "work-session", uid: "work" }),
        account({ id: "music-session", uid: "music" }),
      ])
    )
    const firebase = await importFreshFirebaseModule()
    const active = firebaseMocks.getOrCreateAuth(
      firebaseMocks.getOrCreateApp("work-session")
    )
    active.currentUser = { uid: "work" }
    active.signOut.mockRejectedValueOnce(new Error("storage unavailable"))
    await expect(firebase.removeAccountSession("work-session")).rejects.toThrow(
      "storage unavailable"
    )
    expect(firebase.getActiveAccountID()).toBe("work-session")
    expect(
      firebase.listAccountSessions().map((session) => session.id)
    ).toContain("work-session")
  })
})

describe("account profile identity (DITTO-2482)", () => {
  beforeEach(() => {
    localStorage.clear()
    firebaseMocks.apps.clear()
    firebaseMocks.auths.clear()
  })

  const seedTwoAccounts = () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "personal-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        account({ id: "personal-session", uid: "personal" }),
        account({ id: "work-session", uid: "work" }),
      ])
    )
  }

  it("records one account's profile without touching the other, and keeps it across a reload", async () => {
    seedTwoAccounts()
    const firebase = await importFreshFirebaseModule()
    const listener = vi.fn()
    firebase.onAccountSessionsChanged(listener)

    firebase.rememberAccountProfile("personal", {
      name: "Peyton Spencer",
      handle: "futuretrees",
      avatarURL: "https://cdn.example/p.png",
    })
    expect(listener).toHaveBeenCalledOnce()
    // Recording the same identity again is a no-op: no write, no re-render.
    firebase.rememberAccountProfile("personal", {
      name: "Peyton Spencer",
      handle: "futuretrees",
      avatarURL: "https://cdn.example/p.png",
    })
    expect(listener).toHaveBeenCalledOnce()

    const reloaded = await importFreshFirebaseModule()
    const byID = new Map(
      reloaded.listAccountSessions().map((session) => [session.id, session])
    )
    expect(byID.get("personal-session")?.profile).toEqual({
      name: "Peyton Spencer",
      handle: "futuretrees",
      avatarURL: "https://cdn.example/p.png",
    })
    expect(byID.get("work-session")?.profile).toBeUndefined()
  })

  it("ignores a uid the registry does not hold instead of adding it", async () => {
    seedTwoAccounts()
    const firebase = await importFreshFirebaseModule()
    firebase.rememberAccountProfile("stranger", {
      name: "Someone",
      handle: "someone",
      avatarURL: null,
    })
    expect(firebase.listAccountSessions().map((s) => s.uid)).toEqual([
      "personal",
      "work",
    ])
    expect(
      firebase.listAccountSessions().every((s) => s.profile === undefined)
    ).toBe(true)
  })

  it("keeps a recorded profile when the auth listener re-syncs the account", async () => {
    seedTwoAccounts()
    const firebase = await importFreshFirebaseModule()
    firebase.rememberAccountProfile("work", {
      name: "Work Me",
      handle: "work-me",
      avatarURL: null,
    })
    firebase.syncActiveAccountSession(
      {
        uid: "work",
        email: "work@example.com",
        displayName: null,
        photoURL: null,
      } as never,
      "work-session"
    )
    const work = firebase
      .listAccountSessions()
      .find((session) => session.id === "work-session")
    expect(work?.profile).toEqual({
      name: "Work Me",
      handle: "work-me",
      avatarURL: null,
    })
  })

  it("drops malformed stored profiles instead of rejecting the account", async () => {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, "personal-session")
    localStorage.setItem(
      ACCOUNT_SESSIONS_STORAGE_KEY,
      JSON.stringify([
        { ...account({ id: "personal-session", uid: "personal" }), profile: 7 },
        {
          ...account({ id: "work-session", uid: "work" }),
          profile: { handle: 3, name: "  " },
        },
      ])
    )
    const firebase = await importFreshFirebaseModule()
    expect(firebase.listAccountSessions().map((s) => s.profile)).toEqual([
      undefined,
      undefined,
    ])
  })

  it("forgets the profile with the account on removal", async () => {
    seedTwoAccounts()
    const firebase = await importFreshFirebaseModule()
    firebase.rememberAccountProfile("work", {
      name: "Work Me",
      handle: "work-me",
      avatarURL: null,
    })
    await firebase.removeAccountSession("work-session")
    expect(
      localStorage.getItem(ACCOUNT_SESSIONS_STORAGE_KEY) ?? ""
    ).not.toContain("work-me")
  })
})

describe("restoreAccountSessionUser", () => {
  beforeEach(() => {
    localStorage.clear()
    firebaseMocks.apps.clear()
    firebaseMocks.auths.clear()
  })

  const slotAuth = (accountID: string) =>
    firebaseMocks.getOrCreateAuth(firebaseMocks.getOrCreateApp(accountID))

  it("returns the user once the slot restored it and its credential refreshes", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()
    const user = { uid: "work", getIdToken: vi.fn(async () => "token") }
    slotAuth("work-session").currentUser = user

    await expect(restoreAccountSessionUser("work-session")).resolves.toBe(user)
    expect(slotAuth("work-session").authStateReady).toHaveBeenCalled()
    expect(user.getIdToken).toHaveBeenCalledWith(true)
  })

  it("returns null when the slot holds nobody", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()

    await expect(restoreAccountSessionUser("empty-session")).resolves.toBe(null)
  })

  it("treats a revoked credential as an ended session", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()
    slotAuth("work-session").currentUser = {
      uid: "work",
      getIdToken: vi.fn(async () => {
        throw Object.assign(new Error("revoked"), {
          code: "auth/user-token-expired",
        })
      }),
    }

    await expect(restoreAccountSessionUser("work-session")).resolves.toBe(null)
  })

  it("treats an invalid refresh token as an ended session", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()
    slotAuth("work-session").currentUser = {
      uid: "work",
      getIdToken: vi.fn(async () => {
        throw Object.assign(new Error("invalid refresh token"), {
          code: "auth/invalid-refresh-token",
        })
      }),
    }

    await expect(restoreAccountSessionUser("work-session")).resolves.toBe(null)
  })

  it("does not report a user other than the one whose credential it checked", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()
    const auth = slotAuth("work-session")
    auth.currentUser = {
      uid: "work",
      getIdToken: vi.fn(async () => {
        auth.currentUser = { uid: "someone-else" }
        return "token"
      }),
    }

    await expect(restoreAccountSessionUser("work-session")).resolves.toBe(null)
  })

  it("accepts a fresh User object for the same account", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()
    const auth = slotAuth("work-session")
    const synced = { uid: "work" }
    auth.currentUser = {
      uid: "work",
      getIdToken: vi.fn(async () => {
        auth.currentUser = synced
        return "token"
      }),
    }

    await expect(restoreAccountSessionUser("work-session")).resolves.toBe(
      synced
    )
  })

  it("keeps the user when the refresh fails for an unrelated reason", async () => {
    const { restoreAccountSessionUser } = await importFreshFirebaseModule()
    const user = {
      uid: "work",
      getIdToken: vi.fn(async () => {
        throw Object.assign(new Error("offline"), {
          code: "auth/network-request-failed",
        })
      }),
    }
    slotAuth("work-session").currentUser = user

    await expect(restoreAccountSessionUser("work-session")).resolves.toBe(user)
  })
})
