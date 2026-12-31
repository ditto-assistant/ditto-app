// Runs the real Firebase SDK, because this module depends on its internals: an
// SDK upgrade that renames them must fail here, not quietly slow every start.
import { deleteApp, type FirebaseApp, initializeApp } from "firebase/app"
import {
  type Auth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  initializeAuth,
} from "firebase/auth"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  onRestoredProfileChanged,
  POPUP_WARMUP_DELAY_MS,
  restoreSessionInstantly,
} from "./instantAuthRestore"

vi.unmock("firebase/app")
// Vitest resolves the SDK's Node build, which has no browser persistence or
// popup resolver. Load the build the app ships.
vi.mock(
  "firebase/auth",
  () => import("../../node_modules/@firebase/auth/dist/esm/index.js")
)

const API_KEY = "test-key"
const encode = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/=+$/, "")
const nowSeconds = () => Math.floor(Date.now() / 1000)
const token = (exp: number, id = "") =>
  `${encode({ alg: "none" })}.${encode({ sub: "u1", exp, iat: exp - 3600, id })}.x`

let app: FirebaseApp
let count = 0
/** Answers for Google's two endpoints, released by each test. */
let refresh: (response: Response) => void
let lookup: (response: Response) => void
let calls: string[]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
const refreshed = () => {
  const next = token(nowSeconds() + 3600, "fresh")
  return json({
    access_token: next,
    id_token: next,
    refresh_token: "r2",
    expires_in: "3600",
    user_id: "u1",
  })
}
const profile = (email = "maya@example.com") =>
  json({
    users: [
      {
        localId: "u1",
        email,
        emailVerified: true,
        providerUserInfo: [{ providerId: "google.com", rawId: "g1" }],
      },
    ],
  })
const failure = (message: string) =>
  json({ error: { code: 400, message } }, 400)

function saveSession({ expired = true, emailVerified = true } = {}) {
  const exp = nowSeconds() + (expired ? -60 : 3000)
  localStorage.setItem(
    `firebase:authUser:${API_KEY}:${app.name}`,
    JSON.stringify({
      uid: "u1",
      email: "maya@example.com",
      emailVerified,
      isAnonymous: false,
      providerData: [
        {
          providerId: emailVerified ? "google.com" : "password",
          uid: "g1",
          email: "maya@example.com",
          displayName: null,
          phoneNumber: null,
          photoURL: null,
        },
      ],
      stsTokenManager: {
        refreshToken: "r1",
        accessToken: token(exp),
        expirationTime: exp * 1000,
      },
      createdAt: "1",
      lastLoginAt: "1",
      apiKey: API_KEY,
      appName: app.name,
    })
  )
}

function start(options: Parameters<typeof initializeAuth>[1] = {}): Auth {
  const auth = initializeAuth(app, {
    persistence: browserLocalPersistence,
    ...options,
  })
  restoreSessionInstantly(auth)
  return auth
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

beforeEach(() => {
  localStorage.clear()
  calls = []
  app = initializeApp(
    { apiKey: API_KEY, authDomain: "auth.example.com" },
    `restore-${count++}`
  )
  const refreshAnswer = new Promise<Response>((resolve) => (refresh = resolve))
  const lookupAnswer = new Promise<Response>((resolve) => (lookup = resolve))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const refreshing = url.includes("securetoken")
      calls.push(refreshing ? "refresh" : "lookup")
      return (await (refreshing ? refreshAnswer : lookupAnswer)).clone()
    })
  )
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await deleteApp(app)
})

describe("restoreSessionInstantly", () => {
  it("publishes the saved user before Google answers", async () => {
    saveSession()
    const auth = start()
    const seen: (string | null)[] = []
    auth.onAuthStateChanged((user) => seen.push(user?.uid ?? null))
    await auth.authStateReady()
    await settle()
    expect(seen).toEqual(["u1"])
    expect(calls).toEqual(["refresh"])
  })

  it("shares one refresh between every request that needs a token", async () => {
    saveSession()
    const auth = start()
    await auth.authStateReady()
    const tokens = Promise.all(
      Array.from({ length: 5 }, () => auth.currentUser!.getIdToken())
    )
    await settle()
    refresh(refreshed())
    lookup(profile())
    const values = await tokens
    expect(new Set(values).size).toBe(1)
    await settle()
    expect(await auth.currentUser!.getIdToken()).toBe(values[0])
    expect(calls).toEqual(["refresh", "lookup"])
    expect(Object.hasOwn(auth.currentUser!, "getIdToken")).toBe(false)
  })

  it.each(["TOKEN_EXPIRED", "USER_DISABLED", "INVALID_REFRESH_TOKEN"])(
    "signs out when the refresh says %s",
    async (code) => {
      saveSession()
      const auth = start()
      const seen: (string | null)[] = []
      auth.onAuthStateChanged((user) => seen.push(user?.uid ?? null))
      await auth.authStateReady()
      await settle()
      refresh(failure(code))
      await vi.waitFor(() => expect(seen).toEqual(["u1", null]))
      expect(
        localStorage.getItem(`firebase:authUser:${API_KEY}:${app.name}`)
      ).toBeNull()
    }
  )

  it("signs out when the profile check says the account is gone", async () => {
    saveSession({ expired: false })
    const auth = start()
    await auth.authStateReady()
    lookup(failure("USER_NOT_FOUND"))
    await vi.waitFor(() => expect(auth.currentUser).toBeNull())
  })

  it("stays signed in when Google cannot answer", async () => {
    saveSession({ expired: false })
    const auth = start()
    await auth.authStateReady()
    lookup(failure("TOO_MANY_ATTEMPTS_TRY_LATER"))
    await settle()
    expect(auth.currentUser?.uid).toBe("u1")
  })

  it("reports a profile that changed on another device", async () => {
    saveSession({ expired: false })
    const auth = start()
    const reported = Promise.withResolvers<Auth>()
    const stop = onRestoredProfileChanged(reported.resolve)
    await auth.authStateReady()
    lookup(profile("new@example.com"))
    expect(await reported.promise).toBe(auth)
    expect(auth.currentUser?.email).toBe("new@example.com")
    stop()
  })

  it("does not report a profile that is the same", async () => {
    saveSession({ expired: false })
    const auth = start()
    const listener = vi.fn()
    const stop = onRestoredProfileChanged(listener)
    await auth.authStateReady()
    lookup(profile())
    await settle()
    expect(calls).toEqual(["lookup"])
    expect(listener).not.toHaveBeenCalled()
    stop()
  })

  it("waits for Google when the saved address was not verified", async () => {
    saveSession({ expired: false, emailVerified: false })
    const auth = start()
    const seen: (boolean | undefined)[] = []
    auth.onAuthStateChanged((user) => seen.push(user?.emailVerified))
    await settle()
    expect(seen).toEqual([])
    lookup(profile())
    await auth.authStateReady()
    await settle()
    expect(seen).toEqual([true])
  })

  describe("popup iframe on Safari and mobile browsers", () => {
    type Resolver = {
      _shouldInitProactively: boolean
      _initialize: (auth: Auth) => Promise<unknown>
    }
    const withResolver = () => {
      const initialize = vi.fn(() => new Promise(() => {}))
      class SlowResolver {
        _redirectPersistence = browserSessionPersistence
        _shouldInitProactively = true
        _initialize = initialize
        _completeRedirectFn = async () => null
        _overrideRedirectResult() {}
      }
      return {
        initialize,
        auth: start({
          popupRedirectResolver:
            SlowResolver as unknown as typeof browserPopupRedirectResolver,
        }),
      }
    }

    it("no longer holds a signed-in start, and loads later", async () => {
      saveSession({ expired: false })
      vi.useFakeTimers({ toFake: ["setTimeout"] })
      try {
        const { auth, initialize } = withResolver()
        await auth.authStateReady()
        await Promise.resolve()
        expect(auth.currentUser?.uid).toBe("u1")
        expect(initialize).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(POPUP_WARMUP_DELAY_MS)
        expect(initialize).toHaveBeenCalledWith(auth)
      } finally {
        vi.useRealTimers()
      }
    })

    it("loads at once when nobody is signed in", async () => {
      const { auth, initialize } = withResolver()
      await auth.authStateReady()
      await settle()
      expect(initialize).toHaveBeenCalledTimes(1)
    })

    it("still finds the SDK's own resolver switch", () => {
      const auth = start({
        popupRedirectResolver: browserPopupRedirectResolver,
      }) as Auth & { _popupRedirectResolver: Resolver }
      expect("_shouldInitProactively" in auth._popupRedirectResolver).toBe(true)
      expect(typeof auth._popupRedirectResolver._initialize).toBe("function")
    })
  })
})
