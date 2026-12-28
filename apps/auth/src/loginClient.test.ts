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
  customToken: vi.fn(),
  password: vi.fn(),
  signup: vi.fn(),
  verify: vi.fn(async (..._args: unknown[]) => {}),
  resetPassword: vi.fn(async (..._args: unknown[]) => {}),
  sendEmailLink: vi.fn(async (..._args: unknown[]) => {}),
  isEmailLink: vi.fn((..._args: unknown[]) => false),
  signInEmailLink: vi.fn(),
  linkCred: vi.fn(async (..._args: unknown[]) => {}),
  profile: vi.fn(async (..._args: unknown[]) => {}),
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
    static credentialFromError(error: { _cred?: unknown }) {
      return error?._cred ?? null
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
    signInWithCustomToken: sdk.customToken,
    signInWithEmailAndPassword: sdk.password,
    createUserWithEmailAndPassword: sdk.signup,
    sendEmailVerification: sdk.verify,
    sendPasswordResetEmail: sdk.resetPassword,
    sendSignInLinkToEmail: sdk.sendEmailLink,
    isSignInWithEmailLink: sdk.isEmailLink,
    signInWithEmailLink: sdk.signInEmailLink,
    linkWithCredential: sdk.linkCred,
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
    sdk.customToken.mockResolvedValue({ user: sdk.user })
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

  it("signs in with a Bittensor wallet through challenge, signRaw, verify, customToken and /auth/session", async () => {
    const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
    const SIG = `0x${"ab".repeat(64)}`
    const signRaw = vi.fn(async () => ({ id: 1, signature: SIG }))
    const enable = vi.fn(async () => ({
      accounts: { get: vi.fn(async () => [{ address: ALICE }]) },
      signer: { signRaw },
    }))
    vi.stubGlobal("window", {
      location: { origin: "https://auth.heyditto.ai", assign },
      injectedWeb3: { taostats: { enable, version: "1.0.0" } },
    })
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            challengeId: "ch-1",
            message: "Sign in to Ditto as 5Grw",
            expiresAt: "2026-11-29T16:00:00Z",
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            userID: "wallet-uid",
            customToken: "tao-custom-token",
            newAccount: true,
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ returnTo: "/oauth/consent?state=qa-state" }),
          { headers: { "Content-Type": "application/json" } }
        )
      )

    const client = await import("./loginClient")
    await client.bittensorWalletSignIn(
      "https://api.heyditto.ai",
      {
        address: ALICE,
        name: "Taostats Coldkey",
        source: "taostats",
        cryptoType: "sr25519",
      },
      fields()
    )

    expect(signRaw).toHaveBeenCalledOnce()
    expect(sdk.customToken).toHaveBeenCalledWith(
      expect.anything(),
      "tao-custom-token"
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://api.heyditto.ai/api/v5/auth/bittensor/challenge",
      expect.objectContaining({ method: "POST" })
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.heyditto.ai/api/v5/auth/bittensor/verify",
      expect.objectContaining({ method: "POST" })
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/auth/session",
      expect.objectContaining({ method: "POST", credentials: "same-origin" })
    )
    expect(assign).toHaveBeenCalledWith("/oauth/consent?state=qa-state")
  })

  it("tells the page when the account is blocked", async () => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "account_blocked" }), {
        status: 401,
      })
    )
    sdk.popup.mockResolvedValueOnce({ user: sdk.user })
    const client = await import("./loginClient")
    await expect(
      client.providerSignIn("google", fields())
    ).rejects.toMatchObject({ code: "account_blocked" })
  })

  it("maps Bittensor hotkey refusals to fixed user-facing copy", async () => {
    const client = await import("./loginClient")
    const message = client.formatBittensorAuthError({
      code: "bittensor_hotkey_not_allowed",
    })
    expect(message).toContain("Use your coldkey")
    expect(message?.toLowerCase()).not.toContain("hotkey")
  })

  it("handles account-exists-with-different-credential and links on next matching sign-in", async () => {
    const pendingCred = { providerId: "github.com" }
    sdk.popup.mockRejectedValueOnce({
      code: "auth/account-exists-with-different-credential",
      customData: { email: "qa@example.com" },
      _cred: pendingCred,
    })
    const client = await import("./loginClient")
    const outcome = await client.providerSignIn("github", fields())
    expect(outcome).toEqual({
      kind: "conflict",
      email: "qa@example.com",
      providerLabel: "GitHub",
    })
    expect(assign).not.toHaveBeenCalled()

    sdk.popup.mockResolvedValueOnce({ user: sdk.user })
    await client.providerSignIn("google", fields())
    expect(sdk.linkCred).toHaveBeenCalledWith(sdk.user, pendingCred)
    expect(assign).toHaveBeenCalledWith("/oauth/consent?state=qa-state")
  })

  it("sends email sign-in links preserving appReturn and falls back when linkDomain is rejected", async () => {
    sdk.sendEmailLink.mockRejectedValueOnce({
      code: "auth/invalid-hosting-link-domain",
    })
    sdk.sendEmailLink.mockResolvedValueOnce(undefined)
    const storage = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    })

    const f = fields()
    f.set("returnTo", "/")
    f.set("appReturn", "/companies/join/tok")
    const client = await import("./loginClient")
    await client.sendAuthEmailSignInLink("qa@example.com", f)

    expect(sdk.sendEmailLink).toHaveBeenCalledTimes(2)
    expect(sdk.sendEmailLink.mock.calls[0][2]).toMatchObject({
      url: "https://auth.heyditto.ai/login?appReturn=%2Fcompanies%2Fjoin%2Ftok",
      handleCodeInApp: true,
      linkDomain: "app.heyditto.ai",
    })
    expect(sdk.sendEmailLink.mock.calls[1][2]).not.toHaveProperty("linkDomain")
    expect(client.readPendingAuthEmail()).toBe("qa@example.com")
  })

  it("sends password reset with neutral success on user-not-found and continue-URI fallback", async () => {
    sdk.resetPassword.mockRejectedValueOnce({
      code: "auth/unauthorized-continue-uri",
    })
    sdk.resetPassword.mockRejectedValueOnce({ code: "auth/user-not-found" })
    const client = await import("./loginClient")
    await expect(
      client.sendAuthPasswordReset("nobody@example.com", fields())
    ).resolves.toBeUndefined()
    expect(sdk.resetPassword).toHaveBeenCalledTimes(2)
  })

  it("mirrors session cookie to paired API origin and redirects to validated appRedirectURL", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            returnTo: "/",
            appRedirectURL: "https://pr-42-app.heyditto.ai/chat",
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    const f = fields()
    f.set("returnTo", "/")
    f.set("appReturn", "/chat")
    f.set("appURL", "https://pr-42-app.heyditto.ai/")
    f.set("apiURL", "https://pr-42-api.heyditto.ai")

    const client = await import("./loginClient")
    await client.providerSignIn("google", f)

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://pr-42-api.heyditto.ai/api/v5/auth/session",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
      })
    )
    expect(assign).toHaveBeenCalledWith("https://pr-42-app.heyditto.ai/chat")
  })
})
