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
})
