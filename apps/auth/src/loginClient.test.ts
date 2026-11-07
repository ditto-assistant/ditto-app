import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const sdk = vi.hoisted(() => ({
  dependencies: {} as Record<string, unknown>,
  user: {
    uid: "qa-person",
    email: "qa@example.com",
    emailVerified: true,
    providerData: [{ providerId: "password" }],
    getIdToken: vi.fn(async () => "fake-test-id-token"),
  },
  initializeAuth: vi.fn(),
  popup: vi.fn(),
  password: vi.fn(),
  signup: vi.fn(),
  verify: vi.fn(async () => {}),
  profile: vi.fn(async () => {}),
  resolver: class TestPopupResolver {},
  persistence: class TestMemoryPersistence {},
}))

vi.mock("firebase/app", () => ({
  getApps: () => [],
  initializeApp: () => ({ name: "ditto-auth" }),
}))
vi.mock("firebase/auth", () => {
  class Provider {
    scopes: string[] = []
    parameters: Record<string, string> = {}
    constructor(readonly providerId: string) {}
    addScope(scope: string) {
      this.scopes.push(scope)
    }
    setCustomParameters(parameters: Record<string, string>) {
      this.parameters = parameters
    }
  }
  return {
    initializeAuth: sdk.initializeAuth,
    inMemoryPersistence: sdk.persistence,
    browserPopupRedirectResolver: sdk.resolver,
    GoogleAuthProvider: class extends Provider {
      constructor() {
        super("google.com")
      }
    },
    GithubAuthProvider: class extends Provider {
      constructor() {
        super("github.com")
      }
    },
    TwitterAuthProvider: class extends Provider {
      constructor() {
        super("twitter.com")
      }
    },
    OAuthProvider: Provider,
    signInWithPopup: sdk.popup,
    signInWithEmailAndPassword: sdk.password,
    createUserWithEmailAndPassword: sdk.signup,
    sendEmailVerification: sdk.verify,
    updateProfile: sdk.profile,
  }
})

function fields() {
  const form = new FormData()
  form.set("csrfToken", "fake-test-csrf")
  form.set("returnTo", "/oauth/consent?state=qa-state")
  form.set("email", "qa@example.com")
  form.set("password", "fake-test-password")
  form.set("firstName", "QA")
  form.set("lastName", "Person")
  return form
}

describe("auth sign-in client", () => {
  const assign = vi.fn()
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubEnv("VITE_MICROSOFT_SIGN_IN", "true")
    sdk.dependencies = {}
    sdk.user.emailVerified = true
    sdk.user.providerData = [{ providerId: "password" }]
    sdk.initializeAuth.mockImplementation((_app, dependencies) => {
      sdk.dependencies = dependencies
      return { currentUser: sdk.user }
    })
    // Firebase initializeAuth does not install the popup resolver by default.
    // Reject a missing resolver just as signInWithPopup's default-resolver
    // lookup does, so deleting the initialization fix breaks the behavior test.
    sdk.popup.mockImplementation(async () => {
      if (sdk.dependencies.popupRedirectResolver !== sdk.resolver)
        throw new Error("popup resolver is not configured")
      return { user: sdk.user }
    })
    sdk.password.mockResolvedValue({ user: sdk.user })
    sdk.signup.mockResolvedValue({ user: sdk.user })
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ returnTo: "/oauth/consent?state=qa-state" }),
        {
          headers: { "Content-Type": "application/json" },
        }
      )
    )
    vi.stubGlobal("fetch", fetchMock)
    vi.stubGlobal("window", {
      location: { origin: "https://auth.heyditto.ai", assign },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each([
    ["google", "google.com"],
    ["github", "github.com"],
    ["apple", "apple.com"],
    ["twitter", "twitter.com"],
    ["microsoft", "microsoft.com"],
  ])(
    "finishes %s popup sign-in through the cookie-session endpoint",
    async (name, providerID) => {
      const client = await import("./loginClient")
      await client.providerSignIn(name, fields())
      expect(sdk.popup).toHaveBeenCalledOnce()
      expect(sdk.popup.mock.calls[0][1].providerId).toBe(providerID)
      expect(sdk.dependencies.persistence).toBe(sdk.persistence)
      expect(fetchMock).toHaveBeenCalledWith(
        "/auth/session",
        expect.objectContaining({
          method: "POST",
          credentials: "same-origin",
        })
      )
      expect(assign).toHaveBeenCalledWith("/oauth/consent?state=qa-state")
      expect(String(fetchMock.mock.calls[0][1].body)).toContain(
        "idToken=fake-test-id-token"
      )
    }
  )

  it("allows an unverified password sign-in with a linked social provider", async () => {
    sdk.user.emailVerified = false
    sdk.user.providerData = [
      { providerId: "password" },
      { providerId: "google.com" },
    ]
    const client = await import("./loginClient")
    await client.passwordSignIn(fields(), false)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(sdk.verify).not.toHaveBeenCalled()
  })

  it("asks a password-only account to verify without claiming an email was sent", async () => {
    sdk.user.emailVerified = false
    const client = await import("./loginClient")
    expect(await client.passwordSignIn(fields(), false)).toBe("verify")
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sdk.verify).not.toHaveBeenCalled()
  })

  it("keeps signup names and the consent destination through verification", async () => {
    sdk.user.emailVerified = false
    const client = await import("./loginClient")
    expect(await client.passwordSignIn(fields(), true)).toBe("verify")
    expect(sdk.profile).toHaveBeenCalledWith(sdk.user, {
      displayName: "QA Person",
    })
    const body = fetchMock.mock.calls[0][1].body as URLSearchParams
    expect(body.get("signup")).toBe("yes")
    expect(body.get("firstName")).toBe("QA")
    expect(body.get("lastName")).toBe("Person")
    expect(sdk.verify).toHaveBeenCalledWith(sdk.user, {
      url: "https://auth.heyditto.ai/login?redirect=%2Foauth%2Fconsent%3Fstate%3Dqa-state",
      handleCodeInApp: false,
    })
    expect(assign).not.toHaveBeenCalled()
  })

  it("carries only a reference from an unsuccessful session response", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "raw-provider-secret-sentinel",
          referenceId: "qa-reference",
        }),
        { status: 503 }
      )
    )
    const client = await import("./loginClient")
    await expect(
      client.providerSignIn("google", fields())
    ).rejects.toMatchObject({
      message: "Session could not be established",
      referenceId: "qa-reference",
    })
    expect(assign).not.toHaveBeenCalled()
  })
})
