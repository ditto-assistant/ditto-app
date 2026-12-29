import { beforeEach, describe, expect, it, vi } from "vitest"
import { BLOCKED_ACCOUNT_MESSAGE } from "@/lib/blockedAccount"

const ACTION_CODE_SETTINGS = { url: "https://app.heyditto.ai/login" }

vi.mock("@/lib/verificationEmail", () => ({
  sendBrandedVerificationEmail: mocks.sendEmailVerification,
}))

const mocks = vi.hoisted(() => {
  const state = {
    isNativePlatform: false,
    platform: "web",
    accountID: "default",
    currentUser: null as Record<string, unknown> | null,
  }
  return {
    state,
    verifyBeforeUpdateEmail: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    linkWithCredential: vi.fn(async () => ({})),
    unlink: vi.fn(async (_user: unknown, _provider: string) => ({})),
    reauthenticateWithCredential: vi.fn(async () => ({})),
    reauthenticateWithPopup: vi.fn(
      async (_user: unknown, _provider: unknown) => ({})
    ),
    sendEmailVerification: vi.fn(async () => {}),
    sendPasswordResetEmail: vi.fn(
      async (_auth: unknown, _email: string, _settings?: unknown) => {}
    ),
    emailCredential: vi.fn((email: string, password: string) => ({
      kind: "email",
      email,
      password,
    })),
    googleCredential: vi.fn((idToken?: string) => ({
      kind: "google",
      idToken,
    })),
    signInWithGoogle: vi.fn(
      async (): Promise<{ credential?: { idToken?: string } }> => ({
        credential: { idToken: "native-id-token" },
      })
    ),
    nativeSignOut: vi.fn(async () => {}),
    signInWithMicrosoft: vi.fn(async () => ({})),
    nativeGetIdToken: vi.fn(async () => ({ token: "native-ms-id" })),
    exchangeMicrosoftSignIn: vi.fn(async (_idToken: string) => ({
      userID: "uid-1",
      customToken: "custom-ms",
    })),
    signInWithCustomToken: vi.fn(
      async (_auth: unknown, _token: string) => ({})
    ),
    remintActiveSession: vi.fn(async () => true),
    listBittensorIdentities: vi.fn(
      async (): Promise<
        Array<{
          id: string
          address: string
          publicKey: string
          cryptoType: string
          kind: string
          createdAt: string
        }>
      > => []
    ),
    createBittensorChallenge: vi.fn(async () => ({
      challengeId: "ch-1",
      message: "sign-this",
      expiresAt: "2026-12-01T00:00:00Z",
    })),
    verifyBittensorChallenge: vi.fn(async () => ({
      userID: "uid-1",
      customToken: "custom-tao-token",
    })),
    connectWallets: vi.fn(
      async (): Promise<
        Array<{
          address: string
          name: string
          source: string
          cryptoType: "sr25519" | "ed25519"
        }>
      > => []
    ),
    signWithWallet: vi.fn(async () => "0xsig"),
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
    getPlatform: () => mocks.state.platform,
  },
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signInWithGoogle: mocks.signInWithGoogle,
    signInWithMicrosoft: mocks.signInWithMicrosoft,
    getIdToken: mocks.nativeGetIdToken,
    signOut: mocks.nativeSignOut,
  },
}))

vi.mock("firebase/auth", () => ({
  EmailAuthProvider: { credential: mocks.emailCredential },
  GoogleAuthProvider: class {
    static credential = mocks.googleCredential
    parameters: Record<string, string> = {}
    setCustomParameters(parameters: Record<string, string>) {
      this.parameters = parameters
      return this
    }
  },
  GithubAuthProvider: class {},
  TwitterAuthProvider: class {},
  OAuthProvider: class {
    addScope() {
      return this
    }
  },
  linkWithCredential: mocks.linkWithCredential,
  unlink: mocks.unlink,
  reauthenticateWithCredential: mocks.reauthenticateWithCredential,
  reauthenticateWithPopup: mocks.reauthenticateWithPopup,
  sendEmailVerification: mocks.sendEmailVerification,
  sendPasswordResetEmail: mocks.sendPasswordResetEmail,
  signInWithCustomToken: mocks.signInWithCustomToken,
  updatePassword: mocks.updatePassword,
  verifyBeforeUpdateEmail: mocks.verifyBeforeUpdateEmail,
}))

vi.mock("@/lib/firebase", () => {
  const activeAuth = {
    get currentUser() {
      return mocks.state.currentUser
    },
  }
  return {
    getActiveAuth: () => activeAuth,
    getActiveAccountID: () => mocks.state.accountID,
  }
})

vi.mock("@/lib/microsoftSignIn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/microsoftSignIn")>()),
  exchangeMicrosoftSignIn: mocks.exchangeMicrosoftSignIn,
}))

vi.mock("@/lib/sharedSession", () => ({
  remintActiveSession: mocks.remintActiveSession,
}))

vi.mock("@/lib/authActionCodeSettings", () => ({
  withActionCodeSettingsFallback: (
    send: (settings?: unknown) => Promise<unknown>
  ) => send(ACTION_CODE_SETTINGS),
}))

vi.mock("@/api/bittensorAuth", () => ({
  listBittensorIdentities: mocks.listBittensorIdentities,
  createBittensorChallenge: mocks.createBittensorChallenge,
  verifyBittensorChallenge: mocks.verifyBittensorChallenge,
}))

vi.mock("@/lib/bittensorWallet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bittensorWallet")>()),
  connectWallets: mocks.connectWallets,
  signWithWallet: mocks.signWithWallet,
}))

import {
  ActiveAccountChangedError,
  canUnlinkSignInProvider,
  changeEmail,
  changePassword,
  confirmableProviders,
  createPassword,
  describeProviders,
  isCancelledCredentialError,
  mapCredentialError,
  ReauthCancelledError,
  reauthenticateUser,
  sendPasswordResetToSelf,
  unlinkSignInProvider,
  withReauth,
} from "./authCredentials"

function codedError(code: string) {
  return Object.assign(new Error(code), { code })
}

type FakeUserOptions = {
  uid?: string
  email?: string | null
  emailVerified?: boolean
  providers?: string[]
}

function fakeUser(options: FakeUserOptions = {}) {
  const {
    uid = "uid-1",
    email = "old@example.com",
    emailVerified = true,
    providers = ["password"],
  } = options
  return {
    uid,
    email,
    emailVerified,
    providerData: providers.map((providerId) => ({ providerId })),
    reload: vi.fn(async () => {}),
    getIdToken: vi.fn(async () => "token"),
  }
}

function signIn(options: FakeUserOptions = {}) {
  const user = fakeUser(options)
  mocks.state.currentUser = user
  return user
}

const withPassword = async (): Promise<{
  kind: "password"
  password: string
}> => ({ kind: "password", password: "current-pw" })

const withGoogle = async (): Promise<{
  kind: "oauth"
  providerID: "google.com"
}> => ({ kind: "oauth", providerID: "google.com" })

const withMicrosoft = async (): Promise<{
  kind: "oauth"
  providerID: "microsoft.com"
}> => ({ kind: "oauth", providerID: "microsoft.com" })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.unlink.mockReset().mockResolvedValue({})
  mocks.state.isNativePlatform = false
  mocks.state.platform = "web"
  mocks.state.accountID = "default"
  mocks.state.currentUser = null
  mocks.signInWithGoogle.mockResolvedValue({
    credential: { idToken: "native-id-token" },
  })
})

describe("unlinkSignInProvider", () => {
  it("removes the chosen method after refreshing the same account", async () => {
    const user = signIn({ providers: ["google.com", "microsoft.com"] })
    await unlinkSignInProvider("microsoft.com", {
      uid: user.uid,
      accountID: "default",
    })
    expect(user.reload).toHaveBeenCalledOnce()
    expect(mocks.unlink).toHaveBeenCalledWith(user, "microsoft.com")
    expect(mocks.remintActiveSession).toHaveBeenCalledExactlyOnceWith(user)
  })

  it("does not refresh the shared session if unlink fails", async () => {
    const user = signIn({ providers: ["google.com", "microsoft.com"] })
    mocks.unlink.mockRejectedValueOnce(
      codedError("auth/network-request-failed")
    )
    await expect(
      unlinkSignInProvider("microsoft.com", {
        uid: user.uid,
        accountID: "default",
      })
    ).rejects.toThrow()
    expect(mocks.remintActiveSession).not.toHaveBeenCalled()
  })

  it("does not reactivate an account switched during unlink", async () => {
    const user = signIn({ providers: ["google.com", "microsoft.com"] })
    mocks.unlink.mockImplementationOnce(async () => {
      mocks.state.currentUser = fakeUser({ uid: "other" })
      mocks.state.accountID = "other-account"
      return {}
    })
    await unlinkSignInProvider("microsoft.com", {
      uid: user.uid,
      accountID: "default",
    })
    expect(mocks.remintActiveSession).not.toHaveBeenCalled()
  })

  it("refuses to remove the last usable method after refreshing", async () => {
    const user = signIn({ providers: ["google.com", "microsoft.com"] })
    user.reload.mockImplementation(async () => {
      user.providerData = [{ providerId: "microsoft.com" }]
    })
    await expect(
      unlinkSignInProvider("microsoft.com", {
        uid: user.uid,
        accountID: "default",
      })
    ).rejects.toMatchObject({ code: "auth/last-sign-in-method" })
    expect(mocks.unlink).not.toHaveBeenCalled()
  })

  it("refuses to act if the user switches accounts while refreshing", async () => {
    const user = signIn({ providers: ["google.com", "microsoft.com"] })
    user.reload.mockImplementation(async () => {
      mocks.state.accountID = "another-account"
    })
    await expect(
      unlinkSignInProvider("microsoft.com", {
        uid: user.uid,
        accountID: "default",
      })
    ).rejects.toBeInstanceOf(ActiveAccountChangedError)
    expect(mocks.unlink).not.toHaveBeenCalled()
  })

  it("does not count an unverified password or unsupported provider as a way back in", () => {
    const user = fakeUser({
      providers: ["microsoft.com", "password", "unknown.example"],
      emailVerified: false,
    })
    expect(canUnlinkSignInProvider(user as never, "microsoft.com")).toBe(false)
  })

  it("counts Microsoft as a remaining method only when the desktop shell supports it", () => {
    const user = fakeUser({ providers: ["google.com", "microsoft.com"] })
    window.dittoDesktop = {
      auth: { browserSignIn: vi.fn(), browserSignInProviders: ["google"] },
    } as unknown as typeof window.dittoDesktop
    try {
      expect(canUnlinkSignInProvider(user as never, "google.com")).toBe(false)
      window.dittoDesktop!.auth!.browserSignInProviders = [
        "google",
        "microsoft",
      ]
      expect(canUnlinkSignInProvider(user as never, "google.com")).toBe(true)
    } finally {
      delete window.dittoDesktop
    }
  })
})

describe("describeProviders", () => {
  it("reports a password-only account", () => {
    expect(describeProviders(fakeUser() as never)).toEqual({
      email: "old@example.com",
      hasPassword: true,
      federated: [],
      canSetPassword: false,
      isCustomAuthOnly: false,
    })
  })

  it("reports an OAuth-only account as able to set a password", () => {
    const summary = describeProviders(
      fakeUser({ providers: ["google.com"] }) as never
    )
    expect(summary.hasPassword).toBe(false)
    expect(summary.federated).toEqual(["google.com"])
    expect(summary.canSetPassword).toBe(true)
  })

  it("cannot set a password without an email address", () => {
    // X/Twitter and private-email GitHub accounts often have no address, and a
    // password credential cannot be built without one.
    const summary = describeProviders(
      fakeUser({ providers: ["twitter.com"], email: null }) as never
    )
    expect(summary.canSetPassword).toBe(false)
  })

  it("ignores unknown provider ids and tolerates a missing user", () => {
    expect(
      describeProviders(fakeUser({ providers: ["phone"] }) as never).federated
    ).toEqual([])
    expect(describeProviders(null)).toEqual({
      email: null,
      hasPassword: false,
      federated: [],
      canSetPassword: false,
      isCustomAuthOnly: false,
    })
  })
})

describe("reauthenticateUser", () => {
  type AuthUser = Parameters<typeof reauthenticateUser>[0]
  const asUser = (user: unknown) => user as AuthUser

  it("confirms a second account and leaves the active one alone", async () => {
    const active = signIn()
    const other = fakeUser({ uid: "uid-2" })
    await expect(
      reauthenticateUser(asUser(other), {
        kind: "password",
        password: "current-pw",
      })
    ).resolves.toBe(other)
    expect(mocks.reauthenticateWithCredential).toHaveBeenCalledWith(
      other,
      expect.anything()
    )
    // The next request must not use a token from before.
    expect(other.getIdToken).toHaveBeenCalledWith(true)
    expect(active.getIdToken).not.toHaveBeenCalled()
  })

  it("returns the user object a wallet sign-in put in place", async () => {
    const before = signIn({ email: null, providers: [] })
    const wallet = { address: "5Abc", source: "x", name: "x" }
    mocks.listBittensorIdentities.mockResolvedValue([
      {
        id: "1",
        address: "5Abc",
        publicKey: "",
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "",
      },
    ])
    mocks.connectWallets.mockResolvedValue([
      { ...wallet, cryptoType: "sr25519" },
    ])
    const after = fakeUser({ email: null, providers: [] })
    mocks.signInWithCustomToken.mockImplementation(async () => {
      mocks.state.currentUser = after
      return {}
    })
    await expect(
      reauthenticateUser(asUser(before), { kind: "bittensor" })
    ).resolves.toBe(after)
    mocks.signInWithCustomToken.mockImplementation(async () => ({}))
  })

  it("lets the person choose the Google account", async () => {
    const user = signIn({ providers: ["google.com"] })
    await reauthenticateUser(asUser(user), {
      kind: "oauth",
      providerID: "google.com",
    })
    expect(mocks.reauthenticateWithPopup).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        parameters: expect.objectContaining({ prompt: "select_account" }),
      })
    )
  })

  it("offers no provider on Desktop, where its popup can't finish", () => {
    const user = asUser(signIn({ providers: ["google.com", "github.com"] }))
    expect(confirmableProviders(user)).toEqual(["google.com", "github.com"])
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    expect(confirmableProviders(user)).toEqual([])
    vi.unstubAllGlobals()
  })
})

describe("changeEmail", () => {
  // verifyBeforeUpdateEmail changes nothing yet: the address only moves when
  // the user opens the link, possibly on another device. Nothing is revoked
  // here, so there is no cookie to replace.
  it("does not touch the shared session cookie", async () => {
    signIn()
    await changeEmail("new@example.com", withPassword)
    expect(mocks.remintActiveSession).not.toHaveBeenCalled()
  })

  it("sends a confirmation link to a normalized address", async () => {
    const user = signIn()

    await expect(
      changeEmail("  NEW@Example.COM ", withPassword)
    ).resolves.toEqual({ pendingEmail: "new@example.com" })
    expect(mocks.verifyBeforeUpdateEmail).toHaveBeenCalledExactlyOnceWith(
      user,
      "new@example.com",
      ACTION_CODE_SETTINGS
    )
  })

  it("rejects an empty address without calling Firebase", async () => {
    signIn()
    await expect(changeEmail("   ", withPassword)).rejects.toThrow(
      /email address is required/i
    )
    expect(mocks.verifyBeforeUpdateEmail).not.toHaveBeenCalled()
  })

  it("never calls updateEmail, which enumeration protection disables", async () => {
    signIn()
    await changeEmail("new@example.com", withPassword)
    // The mocked module has no updateEmail export at all, so importing it would
    // fail the suite — this asserts the contract stays that way.
    const firebaseAuth = await import("firebase/auth")
    expect("updateEmail" in firebaseAuth).toBe(false)
  })
})

describe("withReauth", () => {
  // A user who HAS a password is verified BEFORE the operation, every time.
  // updatePassword/verifyBeforeUpdateEmail take no old password and succeed on
  // their own inside Firebase's recent-login window, so checking only when
  // Firebase complains left the "Current password" field decorative — a wrong
  // value was ignored and the change went through. Confirmed on the preview.
  it("verifies a password user before the operation, not only on demand", async () => {
    const user = signIn({ providers: ["password"] })
    const resolveReauth = vi.fn(withPassword)
    const op = vi.fn(async () => "done")

    await expect(withReauth(op, resolveReauth)).resolves.toBe("done")
    expect(resolveReauth).toHaveBeenCalledOnce()
    expect(mocks.reauthenticateWithCredential).toHaveBeenCalledExactlyOnceWith(
      user,
      { kind: "email", email: "old@example.com", password: "current-pw" }
    )
    expect(op).toHaveBeenCalledOnce()
  })

  it("does not run the operation when the current password is wrong", async () => {
    signIn({ providers: ["password"] })
    const op = vi.fn(async () => "done")
    mocks.reauthenticateWithCredential.mockRejectedValueOnce(
      codedError("auth/invalid-credential")
    )

    await expect(withReauth(op, withPassword)).rejects.toMatchObject({
      code: "auth/invalid-credential",
    })
    expect(op).not.toHaveBeenCalled()
  })

  it("refuses a password user who supplied no current password", async () => {
    signIn({ providers: ["password"] })
    const op = vi.fn(async () => "done")

    await expect(
      withReauth(op, async () => {
        throw codedError("auth/missing-password")
      })
    ).rejects.toMatchObject({ code: "auth/missing-password" })
    expect(op).not.toHaveBeenCalled()
    expect(mocks.reauthenticateWithCredential).not.toHaveBeenCalled()
  })

  it("keeps an OAuth-only user's provider round-trip lazy", async () => {
    // Nothing to verify and no field to fill, so do not force a popup when
    // Firebase has not asked for one.
    signIn({ providers: ["google.com"] })
    const resolveReauth = vi.fn(withGoogle)

    await expect(withReauth(async () => "done", resolveReauth)).resolves.toBe(
      "done"
    )
    expect(resolveReauth).not.toHaveBeenCalled()
    expect(mocks.reauthenticateWithPopup).not.toHaveBeenCalled()
  })

  it("re-authenticates an OAuth user on demand and retries exactly once", async () => {
    const user = signIn({ providers: ["google.com"] })
    const resolveReauth = vi.fn(withGoogle)
    const op = vi
      .fn()
      .mockRejectedValueOnce(codedError("auth/requires-recent-login"))
      .mockResolvedValueOnce("done")

    await expect(withReauth(op, resolveReauth)).resolves.toBe("done")
    expect(resolveReauth).toHaveBeenCalledOnce()
    expect(op).toHaveBeenCalledTimes(2)
    expect(mocks.reauthenticateWithPopup).toHaveBeenCalledOnce()
    expect(mocks.reauthenticateWithPopup.mock.calls[0]?.[0]).toBe(user)
  })

  it("surfaces a second failure instead of looping", async () => {
    signIn({ providers: ["google.com"] })
    const op = vi
      .fn()
      .mockRejectedValue(codedError("auth/requires-recent-login"))

    await expect(withReauth(op, withGoogle)).rejects.toMatchObject({
      code: "auth/requires-recent-login",
    })
    expect(op).toHaveBeenCalledTimes(2)
  })

  it("propagates an unrelated error without re-authenticating", async () => {
    signIn({ providers: ["google.com"] })
    const resolveReauth = vi.fn(withGoogle)
    const op = vi
      .fn()
      .mockRejectedValue(codedError("auth/email-already-in-use"))

    await expect(withReauth(op, resolveReauth)).rejects.toMatchObject({
      code: "auth/email-already-in-use",
    })
    expect(resolveReauth).not.toHaveBeenCalled()
    expect(op).toHaveBeenCalledOnce()
  })

  it("propagates a cancelled reauth prompt", async () => {
    signIn({ providers: ["google.com"] })
    const op = vi
      .fn()
      .mockRejectedValue(codedError("auth/requires-recent-login"))

    await expect(
      withReauth(op, async () => {
        throw new ReauthCancelledError()
      })
    ).rejects.toBeInstanceOf(ReauthCancelledError)
    expect(op).toHaveBeenCalledOnce()
  })

  it("bridges a native credential and resets the shared plugin session", async () => {
    mocks.state.isNativePlatform = true
    mocks.state.platform = "ios"
    const user = signIn({ providers: ["google.com"] })
    const op = vi
      .fn()
      .mockRejectedValueOnce(codedError("auth/requires-recent-login"))
      .mockResolvedValueOnce("done")

    await expect(withReauth(op, withGoogle)).resolves.toBe("done")
    expect(mocks.reauthenticateWithPopup).not.toHaveBeenCalled()
    expect(mocks.signInWithGoogle).toHaveBeenCalledOnce()
    expect(mocks.reauthenticateWithCredential).toHaveBeenCalledExactlyOnceWith(
      user,
      { kind: "google", idToken: "native-id-token" }
    )
    // Once before acquiring the credential and once after, so no other
    // account's native session is left behind.
    expect(mocks.nativeSignOut).toHaveBeenCalledTimes(2)
  })

  it("re-authenticates a native Microsoft account by signing it in again", async () => {
    mocks.state.isNativePlatform = true
    mocks.state.platform = "ios"
    signIn({ providers: ["microsoft.com"] })
    const op = vi
      .fn()
      .mockRejectedValueOnce(codedError("auth/requires-recent-login"))
      .mockResolvedValueOnce("done")

    await expect(withReauth(op, withMicrosoft)).resolves.toBe("done")
    expect(mocks.signInWithMicrosoft).toHaveBeenCalledOnce()
    expect(mocks.exchangeMicrosoftSignIn).toHaveBeenCalledExactlyOnceWith(
      "native-ms-id"
    )
    expect(mocks.signInWithCustomToken).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "custom-ms"
    )
    // Firebase has no native Microsoft credential to re-authenticate with.
    expect(mocks.reauthenticateWithCredential).not.toHaveBeenCalled()
    expect(op).toHaveBeenCalledTimes(2)
    expect(mocks.nativeSignOut).toHaveBeenCalledTimes(2)
  })

  it("refuses a native Microsoft account that belongs to another user", async () => {
    mocks.state.isNativePlatform = true
    signIn({ providers: ["microsoft.com"] })
    mocks.exchangeMicrosoftSignIn.mockResolvedValueOnce({
      userID: "someone-else",
      customToken: "custom-other",
    })
    const op = vi
      .fn()
      .mockRejectedValue(codedError("auth/requires-recent-login"))

    await expect(withReauth(op, withMicrosoft)).rejects.toMatchObject({
      code: "auth/user-mismatch",
    })
    expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()
    expect(op).toHaveBeenCalledOnce()
    expect(mocks.nativeSignOut).toHaveBeenCalledTimes(2)
  })

  it("does not sign a native Microsoft reauth into an account switched to meanwhile", async () => {
    mocks.state.isNativePlatform = true
    signIn({ providers: ["microsoft.com"] })
    mocks.exchangeMicrosoftSignIn.mockImplementationOnce(async () => {
      // The person switches Ditto accounts while the exchange is in flight.
      mocks.state.accountID = "second"
      signIn({ uid: "uid-2", providers: ["google.com"] })
      return { userID: "uid-1", customToken: "custom-ms" }
    })
    const op = vi
      .fn()
      .mockRejectedValue(codedError("auth/requires-recent-login"))

    await expect(withReauth(op, withMicrosoft)).rejects.toBeInstanceOf(
      ActiveAccountChangedError
    )
    expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()
    expect(op).toHaveBeenCalledOnce()
  })

  it("resets the native session even when the provider flow fails", async () => {
    mocks.state.isNativePlatform = true
    signIn({ providers: ["google.com"] })
    mocks.signInWithGoogle.mockResolvedValue({ credential: {} })
    const op = vi
      .fn()
      .mockRejectedValue(codedError("auth/requires-recent-login"))

    await expect(withReauth(op, withGoogle)).rejects.toThrow(/credential/i)
    expect(mocks.nativeSignOut).toHaveBeenCalledTimes(2)
  })

  it("aborts without acting when the signed-in user changed", async () => {
    signIn({ uid: "uid-1", providers: ["password"] })
    const op = vi.fn(async () => "done")

    await expect(
      withReauth(op, async () => {
        signIn({ uid: "uid-2", providers: ["password"] })
        return { kind: "password", password: "current-pw" }
      })
    ).rejects.toBeInstanceOf(ActiveAccountChangedError)
    expect(op).not.toHaveBeenCalled()
    expect(mocks.reauthenticateWithCredential).not.toHaveBeenCalled()
  })

  it("aborts without acting when the active account slot changed", async () => {
    signIn({ uid: "uid-1", providers: ["password"] })
    const op = vi.fn(async () => "done")

    await expect(
      withReauth(op, async () => {
        mocks.state.accountID = "account-2"
        return { kind: "password", password: "current-pw" }
      })
    ).rejects.toBeInstanceOf(ActiveAccountChangedError)
    expect(op).not.toHaveBeenCalled()
  })

  it("aborts when the user signs out during the reauth prompt", async () => {
    signIn({ uid: "uid-1", providers: ["password"] })
    const op = vi.fn(async () => "done")

    await expect(
      withReauth(op, async () => {
        mocks.state.currentUser = null
        return { kind: "password", password: "current-pw" }
      })
    ).rejects.toBeInstanceOf(ActiveAccountChangedError)
    expect(op).not.toHaveBeenCalled()
  })

  it("fails when nobody is signed in", async () => {
    await expect(withReauth(async () => "done", withPassword)).rejects.toThrow(
      /No signed-in user/
    )
  })
})

describe("changePassword", () => {
  it("updates the password for the active user", async () => {
    const user = signIn()
    await changePassword("new-password", withPassword)
    expect(mocks.updatePassword).toHaveBeenCalledExactlyOnceWith(
      user,
      "new-password"
    )
  })

  // Firebase revokes every credential minted before the change, the shared
  // session cookie included. Without a replacement the user who changed their
  // own password is quietly signed out of the consoles and share pages on this
  // very browser.
  it("replaces the shared session cookie the change just revoked", async () => {
    const user = signIn()
    await changePassword("new-password", withPassword)
    expect(mocks.remintActiveSession).toHaveBeenCalledExactlyOnceWith(
      user,
      undefined
    )
  })

  it("does not renew a different account after switching during the update", async () => {
    signIn()
    mocks.updatePassword.mockImplementationOnce(async () => {
      signIn({ uid: "other-user" })
      mocks.state.accountID = "other-slot"
    })
    await changePassword("new-password", withPassword)
    expect(mocks.remintActiveSession).not.toHaveBeenCalled()
  })

  it("leaves the cookie alone when the change fails", async () => {
    signIn()
    mocks.updatePassword.mockRejectedValueOnce(codedError("auth/weak-password"))
    await expect(changePassword("short", withPassword)).rejects.toThrow()
    expect(mocks.remintActiveSession).not.toHaveBeenCalled()
  })
})

describe("createPassword", () => {
  it("keeps post-link work on the original account after a switch", async () => {
    const original = signIn({ providers: ["google.com"] })
    const other = fakeUser({
      uid: "other",
      providers: ["password"],
      emailVerified: false,
    })
    mocks.linkWithCredential.mockImplementationOnce(async () => {
      mocks.state.currentUser = other
      mocks.state.accountID = "other-slot"
      return {}
    })
    await expect(createPassword("new-password", withGoogle)).resolves.toEqual({
      needsEmailVerification: false,
    })
    expect(original.reload).toHaveBeenCalledOnce()
    expect(other.reload).not.toHaveBeenCalled()
    expect(mocks.remintActiveSession).not.toHaveBeenCalled()
    expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
  })

  it("links a credential built from the account's own email", async () => {
    // The single most important assertion here: EmailAuthProvider.credential
    // accepts any address, and a different one would silently change the
    // account email and mark it unverified, with no proof of ownership.
    const user = signIn({ providers: ["google.com"] })

    await expect(createPassword("new-password", withGoogle)).resolves.toEqual({
      needsEmailVerification: false,
    })
    expect(mocks.emailCredential).toHaveBeenCalledExactlyOnceWith(
      "old@example.com",
      "new-password"
    )
    expect(mocks.linkWithCredential).toHaveBeenCalledExactlyOnceWith(user, {
      kind: "email",
      email: "old@example.com",
      password: "new-password",
    })
  })

  it("refuses an account with no email address", async () => {
    signIn({ providers: ["twitter.com"], email: null })

    await expect(createPassword("new-password", withGoogle)).rejects.toThrow(
      /Add an email address/i
    )
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
  })

  it("refuses when the account already has a password", async () => {
    // Answered from our own state, so a repeat submission cannot surface a
    // backend code that reads as though someone else owns the address.
    signIn({ providers: ["google.com", "password"] })

    await expect(
      createPassword("another-password", withGoogle)
    ).rejects.toMatchObject({
      code: "auth/provider-already-linked",
    })
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
  })

  it("refreshes the user and token so the route guard sees the new providers", async () => {
    // Order matters: the gate is evaluated from the RELOADED user, so a reload
    // after the check (or none at all) would judge the pre-link providers.
    const order: string[] = []
    const user = signIn({ providers: ["google.com"] })
    mocks.linkWithCredential.mockImplementation(async () => {
      order.push("link")
      return {}
    })
    user.reload.mockImplementation(async () => void order.push("reload"))
    user.getIdToken.mockImplementation(async (force?: boolean) => {
      order.push(force ? "getIdToken(force)" : "getIdToken")
      return "token"
    })

    await createPassword("new-password", withGoogle)

    expect(order).toEqual(["link", "reload", "getIdToken(force)"])
    expect(user.reload).toHaveBeenCalledOnce()
    expect(user.getIdToken).toHaveBeenCalledWith(true)
  })

  it("keeps an unverified federated user authorized without emailing them", async () => {
    // Linking never drops the federated provider, so hasNonPasswordProvider
    // stays true and the email-verification gate cannot start applying.
    const user = signIn({ providers: ["google.com"], emailVerified: false })
    mocks.linkWithCredential.mockImplementation(async () => {
      // The realistic post-link state: the federated provider survives.
      user.providerData.push({ providerId: "password" })
      return {}
    })

    await expect(createPassword("new-password", withGoogle)).resolves.toEqual({
      needsEmailVerification: false,
    })
    expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
  })

  it("sends a verification email if linking somehow left the account gated", async () => {
    const user = signIn({ providers: ["google.com"] })
    mocks.linkWithCredential.mockImplementation(async () => {
      // The pathological shape: the federated provider is gone, so an
      // unverified account would be bounced to /login on the next navigation.
      user.providerData = [{ providerId: "password" }]
      user.emailVerified = false
      return {}
    })

    await expect(createPassword("new-password", withGoogle)).resolves.toEqual({
      needsEmailVerification: true,
    })
    expect(mocks.sendEmailVerification).toHaveBeenCalledOnce()
  })
})

describe("sendPasswordResetToSelf", () => {
  it("sends a reset link to the signed-in address", async () => {
    signIn()
    await expect(sendPasswordResetToSelf()).resolves.toEqual({
      email: "old@example.com",
    })
    expect(mocks.sendPasswordResetEmail).toHaveBeenCalledOnce()
    expect(mocks.sendPasswordResetEmail.mock.calls[0]?.[1]).toBe(
      "old@example.com"
    )
  })

  it("fails when the account has no email address", async () => {
    signIn({ email: null })
    await expect(sendPasswordResetToSelf()).rejects.toThrow(/no email address/i)
    expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled()
  })
})

describe("isCancelledCredentialError", () => {
  it.each([
    "auth/popup-closed-by-user",
    "auth/cancelled-popup-request",
    "auth/user-cancelled",
  ])("treats %s as a cancellation", (code) => {
    expect(isCancelledCredentialError(codedError(code))).toBe(true)
  })

  it("treats a dismissed reauth prompt as a cancellation", () => {
    expect(isCancelledCredentialError(new ReauthCancelledError())).toBe(true)
  })

  it.each(["auth/invalid-credential", "auth/too-many-requests"])(
    "does not treat %s as a cancellation",
    (code) => {
      expect(isCancelledCredentialError(codedError(code))).toBe(false)
    }
  )
})

describe("credential redaction", () => {
  const SECRET = "sup3r-secret-password"

  it.each([
    "auth/invalid-credential",
    "auth/weak-password",
    "auth/email-already-in-use",
    "auth/too-many-requests",
    "auth/some-unmapped-code",
  ])("never echoes the attempted password for %s", (code) => {
    // Messages come from a fixed catalogue and interpolate nothing, so a
    // credential cannot reach a toast, an inline error or a log line.
    const message = mapCredentialError(
      Object.assign(new Error(`request failed for ${SECRET}`), { code })
    )
    expect(message).not.toContain(SECRET)
  })

  it("never echoes a rejected email address", () => {
    const message = mapCredentialError(
      Object.assign(new Error("nope"), {
        code: "auth/email-already-in-use",
        customData: { email: "victim@example.com" },
      })
    )
    expect(message).not.toContain("victim@example.com")
  })

  it("does not put the new password in the rejection when there is no email", async () => {
    signIn({ providers: ["twitter.com"], email: null })

    await expect(createPassword(SECRET, withGoogle)).rejects.toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining(SECRET),
      })
    )
  })

  it("does not put the requested address in an empty-email rejection", async () => {
    signIn({ providers: ["password"] })
    await expect(changeEmail("   ", withPassword)).rejects.toThrow(
      /email address is required/i
    )
  })
})

describe("credential lifecycle", () => {
  it("reports both providers once a password is linked", async () => {
    signIn({ providers: ["google.com"] })
    expect(describeProviders(mocks.state.currentUser as never)).toMatchObject({
      hasPassword: false,
      canSetPassword: true,
    })

    mocks.linkWithCredential.mockImplementation(async () => {
      signIn({ providers: ["google.com", "password"] })
      return {}
    })
    await createPassword("new-password", withGoogle)

    expect(describeProviders(mocks.state.currentUser as never)).toMatchObject({
      hasPassword: true,
      federated: ["google.com"],
      canSetPassword: false,
    })
  })

  it("starts verifying the current password once one exists", async () => {
    // Before linking, an OAuth-only user is not asked for a password. After
    // linking they have one, so every later change must prove it.
    signIn({ providers: ["google.com", "password"] })
    const resolveReauth = vi.fn(withPassword)

    await changePassword("another-password", resolveReauth)

    expect(resolveReauth).toHaveBeenCalledOnce()
    expect(mocks.reauthenticateWithCredential).toHaveBeenCalledOnce()
    expect(mocks.updatePassword).toHaveBeenCalledOnce()
  })

  it("fails closed when listing Bittensor identities fails during wallet re-auth", async () => {
    signIn({ email: null, providers: [] })
    mocks.listBittensorIdentities.mockRejectedValueOnce(new Error("offline"))

    const op = vi
      .fn()
      .mockRejectedValueOnce(codedError("auth/requires-recent-login"))
    await expect(
      withReauth(op, async () => ({ kind: "bittensor" }))
    ).rejects.toThrow("offline")

    expect(mocks.connectWallets).not.toHaveBeenCalled()
    expect(mocks.createBittensorChallenge).not.toHaveBeenCalled()
  })

  it("refuses wallet re-auth when the account has no sign-in Bittensor identity", async () => {
    signIn({ email: null, providers: [] })
    mocks.listBittensorIdentities.mockResolvedValueOnce([
      {
        id: "dep-1",
        address: "5DepositOnlyKey",
        publicKey: "0x01",
        cryptoType: "sr25519",
        kind: "deposit-key",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ])

    const op = vi
      .fn()
      .mockRejectedValueOnce(codedError("auth/requires-recent-login"))
    await expect(
      withReauth(op, async () => ({ kind: "bittensor" }))
    ).rejects.toMatchObject({ code: "auth/user-mismatch" })

    expect(mocks.connectWallets).not.toHaveBeenCalled()
    expect(mocks.createBittensorChallenge).not.toHaveBeenCalled()
  })

  it("re-authenticates only with a wallet matching a linked sign-in identity", async () => {
    const ownedKey = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
    const unrelatedKey = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
    signIn({ email: null, providers: [] })
    mocks.listBittensorIdentities.mockResolvedValueOnce([
      {
        id: "id-1",
        address: ownedKey,
        publicKey: "0x02",
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ])
    mocks.connectWallets.mockResolvedValueOnce([
      {
        address: unrelatedKey,
        name: "Other",
        source: "crucible-wallet",
        cryptoType: "sr25519",
      },
      {
        address: ownedKey,
        name: "Main",
        source: "crucible-wallet",
        cryptoType: "sr25519",
      },
    ])

    const op = vi
      .fn()
      .mockRejectedValueOnce(codedError("auth/requires-recent-login"))
      .mockResolvedValueOnce("ok")

    const result = await withReauth(op, async () => ({ kind: "bittensor" }))

    expect(result).toBe("ok")
    expect(mocks.createBittensorChallenge).toHaveBeenCalledWith({
      address: ownedKey,
      cryptoType: "sr25519",
      purpose: "sign-in",
    })
    expect(mocks.signInWithCustomToken).toHaveBeenCalledWith(
      expect.anything(),
      "custom-tao-token"
    )
  })
})

describe("mapCredentialError", () => {
  it.each([
    ["auth/invalid-email", "That doesn't look like a valid email address."],
    [
      "auth/email-already-in-use",
      "That email is already used by another Ditto account.",
    ],
    ["auth/weak-password", "Please use at least 6 characters."],
    [
      "auth/provider-already-linked",
      "This sign-in method is already linked to your account.",
    ],
    [
      "auth/credential-already-in-use",
      "Those credentials already belong to another Ditto account.",
    ],
    ["auth/invalid-credential", "That password isn't right."],
    ["auth/wrong-password", "That password isn't right."],
    ["auth/missing-password", "Please enter your current password."],
    [
      "auth/user-mismatch",
      "That's a different account. Reload the page and try again.",
    ],
    [
      "auth/popup-blocked",
      "Allow popups for this site so we can confirm it's you.",
    ],
    [
      "auth/too-many-requests",
      "Too many attempts. Please try again in a few minutes.",
    ],
    ["auth/user-token-expired", "Your session expired. Please sign in again."],
    ["account_blocked", BLOCKED_ACCOUNT_MESSAGE],
    [
      "auth/network-request-failed",
      "Network error. Check your connection and try again.",
    ],
    [
      "auth/operation-not-allowed",
      "This change isn't available right now. Please contact support.",
    ],
    [
      "auth/unauthorized-continue-uri",
      "We couldn't send the email from this build. Try again on app.heyditto.ai.",
    ],
  ])("maps %s", (code, expected) => {
    expect(mapCredentialError(codedError(code))).toBe(expected)
  })

  it("reports an account switch in its own terms", () => {
    expect(mapCredentialError(new ActiveAccountChangedError())).toBe(
      "Your active account changed. Please try again."
    )
  })

  it("falls back for unknown codes and non-Firebase errors", () => {
    expect(mapCredentialError(codedError("auth/some-new-code"))).toBe(
      "Something went wrong. Please try again."
    )
    expect(mapCredentialError(new Error("boom"))).toBe(
      "Something went wrong. Please try again."
    )
    expect(mapCredentialError(null)).toBe(
      "Something went wrong. Please try again."
    )
  })

  it("uses a caller-supplied fallback", () => {
    expect(mapCredentialError(new Error("boom"), "Custom fallback")).toBe(
      "Custom fallback"
    )
  })
})
