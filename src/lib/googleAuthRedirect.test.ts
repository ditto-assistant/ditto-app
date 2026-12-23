import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const redirectAuth = {
    signOut: vi.fn(async () => undefined),
  }
  const state = {
    apps: [] as Array<{ name: string }>,
  }

  return {
    credential: { providerId: "google.com" },
    credentialFromResult: vi.fn(),
    getAuth: vi.fn(() => redirectAuth),
    getRedirectResult: vi.fn(),
    initializeApp: vi.fn((_: unknown, name: string) => {
      const app = { name }
      state.apps.push(app)
      return app
    }),
    mainAuth: { name: "main" },
    mainUser: { uid: "main-user" },
    redirectAuth,
    setPendingRedirect: vi.fn(),
    signInWithCredential: vi.fn(),
    signInWithRedirect: vi.fn(),
    state,
  }
})

vi.mock("firebase/app", () => ({
  getApps: () => mocks.state.apps,
  initializeApp: mocks.initializeApp,
}))

vi.mock("firebase/auth", () => ({
  getAuth: mocks.getAuth,
  getRedirectResult: mocks.getRedirectResult,
  GoogleAuthProvider: class {
    static credentialFromResult = mocks.credentialFromResult
  },
  signInWithCredential: mocks.signInWithCredential,
  signInWithRedirect: mocks.signInWithRedirect,
}))

vi.mock("@/lib/pendingRedirect", () => ({
  setPendingRedirect: mocks.setPendingRedirect,
}))

vi.stubEnv(
  "VITE_GOOGLE_REDIRECT_HOSTS",
  " ditto-app-dev--pr2376-codex-chat-connector-7d7vwkeu.web.app, V2.HEYDITTO.AI,assistant.heyditto.ai "
)

const {
  beginGoogleRedirectSignIn,
  completeGoogleRedirectSignIn,
  hasPendingGoogleRedirect,
  shouldFallbackGooglePopupToRedirect,
  supportsGoogleRedirectHostname,
} = await import("./googleAuthRedirect")

const PREVIEW_HOST =
  "ditto-app-dev--pr2376-codex-chat-connector-7d7vwkeu.web.app"

describe("Google redirect auth", () => {
  afterAll(() => {
    vi.unstubAllEnvs()
  })

  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    mocks.state.apps = []
    mocks.credentialFromResult.mockReset()
    mocks.getAuth.mockClear()
    mocks.getRedirectResult.mockReset()
    mocks.initializeApp.mockClear()
    mocks.redirectAuth.signOut.mockClear()
    mocks.setPendingRedirect.mockClear()
    mocks.signInWithCredential.mockReset()
    mocks.signInWithRedirect.mockReset()
  })

  it("allows only exact, configured same-origin Firebase Hosting callbacks", () => {
    expect(supportsGoogleRedirectHostname(PREVIEW_HOST)).toBe(true)
    expect(supportsGoogleRedirectHostname(PREVIEW_HOST.toUpperCase())).toBe(
      true
    )
    expect(supportsGoogleRedirectHostname("assistant.heyditto.ai")).toBe(true)
    expect(supportsGoogleRedirectHostname("v2.heyditto.ai")).toBe(true)
    expect(
      supportsGoogleRedirectHostname(
        "ditto-app-dev--pr9999-unregistered.web.app"
      )
    ).toBe(false)
    expect(supportsGoogleRedirectHostname("ditto-app-dev.web.app")).toBe(false)
    expect(supportsGoogleRedirectHostname("localhost")).toBe(false)
    expect(supportsGoogleRedirectHostname("v2.heyditto.ai.evil.example")).toBe(
      false
    )
  })

  it.each([
    "auth/popup-blocked",
    "auth/cancelled-popup-request",
    "auth/operation-not-supported-in-this-environment",
  ])("falls back to redirect for %s", (code) => {
    expect(shouldFallbackGooglePopupToRedirect({ code })).toBe(true)
  })

  it.each(["auth/popup-closed-by-user", "auth/network-request-failed"])(
    "does not redirect after %s",
    (code) => {
      expect(shouldFallbackGooglePopupToRedirect({ code })).toBe(false)
    }
  )

  it("starts a same-origin redirect and preserves the return destination", async () => {
    const provider = { providerId: "google.com" }
    mocks.signInWithRedirect.mockResolvedValue(undefined)

    await beginGoogleRedirectSignIn(
      provider as never,
      "/settings/apps",
      PREVIEW_HOST
    )

    expect(mocks.initializeApp).toHaveBeenCalledWith(
      expect.objectContaining({ authDomain: PREVIEW_HOST }),
      "ditto-google-web-redirect"
    )
    expect(mocks.setPendingRedirect).toHaveBeenCalledWith("/settings/apps")
    expect(mocks.signInWithRedirect).toHaveBeenCalledWith(
      mocks.redirectAuth,
      provider
    )
    expect(hasPendingGoogleRedirect()).toBe(true)
  })

  it("rejects an unsupported host without remembering a return destination", async () => {
    await expect(
      beginGoogleRedirectSignIn(
        { providerId: "google.com" } as never,
        "/settings/apps",
        "localhost"
      )
    ).rejects.toThrow()
    expect(mocks.setPendingRedirect).not.toHaveBeenCalled()
    expect(mocks.signInWithRedirect).not.toHaveBeenCalled()
  })

  it("bridges the redirect credential into the active auth instance", async () => {
    mocks.signInWithRedirect.mockResolvedValue(undefined)
    await beginGoogleRedirectSignIn({} as never, "/", PREVIEW_HOST)

    mocks.getRedirectResult.mockResolvedValue({
      user: { uid: "redirect-user" },
    })
    mocks.credentialFromResult.mockReturnValue(mocks.credential)
    mocks.signInWithCredential.mockResolvedValue({ user: mocks.mainUser })

    const user = await completeGoogleRedirectSignIn(
      mocks.mainAuth as never,
      PREVIEW_HOST
    )

    expect(user).toBe(mocks.mainUser)
    expect(mocks.signInWithCredential).toHaveBeenCalledWith(
      mocks.mainAuth,
      mocks.credential
    )
    expect(mocks.redirectAuth.signOut).toHaveBeenCalledOnce()
    expect(hasPendingGoogleRedirect()).toBe(false)
  })

  it("keeps redirect transaction state scoped to the initiating tab", async () => {
    mocks.signInWithRedirect.mockResolvedValue(undefined)
    await beginGoogleRedirectSignIn({} as never, "/", PREVIEW_HOST)

    expect(hasPendingGoogleRedirect()).toBe(true)
    window.sessionStorage.clear()
    expect(hasPendingGoogleRedirect()).toBe(false)
  })

  it("clears a failed redirect transaction so reloads do not loop", async () => {
    mocks.signInWithRedirect.mockResolvedValue(undefined)
    await beginGoogleRedirectSignIn({} as never, "/", PREVIEW_HOST)
    mocks.getRedirectResult.mockResolvedValue(null)

    await expect(
      completeGoogleRedirectSignIn(mocks.mainAuth as never, PREVIEW_HOST)
    ).rejects.toThrow("without a redirect result")
    expect(mocks.redirectAuth.signOut).toHaveBeenCalledOnce()
    expect(hasPendingGoogleRedirect()).toBe(false)
  })
})
