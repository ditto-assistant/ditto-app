import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  user: null as User | null,
  accountID: "account-a",
  native: false,
  confirm: vi.fn(),
  linkWithPopup: vi.fn(),
  linkWithCredential: vi.fn(),
  unlink: vi.fn(),
  nativeCredential: vi.fn(),
  resetNative: vi.fn(),
  nativeBrowser: vi.fn(),
  apiBase: "https://api.heyditto.ai",
}))
vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: { openInExternalBrowser: mocks.nativeBrowser },
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => mocks.apiBase }))
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}))
vi.mock("firebase/auth", () => ({
  GithubAuthProvider: class {
    addScope() {
      return this
    }
  },
  linkWithPopup: mocks.linkWithPopup,
  linkWithCredential: mocks.linkWithCredential,
  unlink: mocks.unlink,
}))
vi.mock("@/lib/authCredentials", () => ({
  confirmCurrentAccount: mocks.confirm,
  ActiveAccountChangedError: class extends Error {},
}))
vi.mock("@/lib/authProviders", () => ({
  PROVIDER_GITHUB: "github.com",
  acquireNativeOAuthCredential: mocks.nativeCredential,
  resetNativeAuthBridge: mocks.resetNative,
}))
vi.mock("@/lib/firebase", () => ({
  getActiveAccountID: () => mocks.accountID,
  getActiveAuth: () => ({ currentUser: mocks.user }),
}))

import {
  canRemoveGitHubSignIn,
  gitHubSignInBrowserURL,
  hasGitHubSignIn,
  linkGitHubSignIn,
  prepareGitHubSignInLink,
  openGitHubSignInInBrowser,
  removeGitHubSignIn,
} from "./githubSignIn"

function user(providers = ["password"], uid = "ditto-a"): User {
  return {
    uid,
    email: "ditto@example.test",
    emailVerified: true,
    providerData: providers.map((providerId) => ({
      providerId,
      uid: providerId === "github.com" ? "123" : uid,
    })),
    reload: vi.fn(async () => {}),
    getIdToken: vi.fn(async () => "token"),
  } as unknown as User
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.native = false
  mocks.accountID = "account-a"
  mocks.user = user()
  mocks.apiBase = "https://api.heyditto.ai"
  mocks.confirm.mockImplementation(async () => mocks.user)
})
const resolve = vi.fn()

describe("explicit GitHub sign-in linking", () => {
  it("requires new account proof after a failed or cancelled authorization attempt", async () => {
    const authorize = await prepareGitHubSignInLink(resolve)
    mocks.linkWithPopup.mockRejectedValueOnce(
      Object.assign(new Error("cancelled"), {
        code: "auth/popup-closed-by-user",
      })
    )
    await expect(authorize()).rejects.toMatchObject({
      code: "auth/popup-closed-by-user",
    })
    await expect(authorize()).rejects.toMatchObject({
      code: "auth/requires-recent-login",
    })
    expect(mocks.linkWithPopup).toHaveBeenCalledOnce()
  })
  it("does not authorize until the fresh proof continuation is invoked and never reuses it", async () => {
    const authorize = await prepareGitHubSignInLink(resolve)
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
    await authorize()
    await expect(authorize()).rejects.toMatchObject({
      code: "auth/requires-recent-login",
    })
    expect(mocks.linkWithPopup).toHaveBeenCalledTimes(1)
  })

  it("reloads stale provider data before opening GitHub", async () => {
    const current = mocks.user!
    vi.mocked(current.reload).mockImplementationOnce(async () => {
      Object.assign(current, {
        providerData: user(["password", "github.com"]).providerData,
      })
    })
    const authorize = await prepareGitHubSignInLink(resolve)
    await authorize()
    expect(current.reload).toHaveBeenCalledOnce()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
  })

  it("rejects an account switch during the provider refresh", async () => {
    vi.mocked(mocks.user!.reload).mockImplementationOnce(async () => {
      mocks.user = user(["password"], "ditto-b")
    })
    const authorize = await prepareGitHubSignInLink(resolve)
    await expect(authorize()).rejects.toThrow()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
  })

  it("rejects expired proof and a switch between confirmation and authorization", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1000)
    const authorize = await prepareGitHubSignInLink(resolve)
    now.mockReturnValue(302000)
    await expect(authorize()).rejects.toMatchObject({
      code: "auth/requires-recent-login",
    })
    now.mockRestore()
    const next = await prepareGitHubSignInLink(resolve)
    mocks.user = user(["password"], "ditto-b")
    await expect(next()).rejects.toThrow()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
  })
  it("requires existing-account proof before opening GitHub and preserves the existing email", async () => {
    const current = mocks.user!
    await linkGitHubSignIn(resolve)
    expect(mocks.confirm).toHaveBeenCalledWith(resolve)
    expect(mocks.linkWithPopup).toHaveBeenCalledWith(current, expect.anything())
    expect(mocks.confirm.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.linkWithPopup.mock.invocationCallOrder[0]
    )
    expect(current.email).toBe("ditto@example.test")
    expect(current.getIdToken).toHaveBeenCalledWith(true)
  })

  it("does not open GitHub when account confirmation fails", async () => {
    mocks.confirm.mockRejectedValueOnce(new Error("wrong password"))
    await expect(linkGitHubSignIn(resolve)).rejects.toThrow()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
  })

  it("never falls back to signing in or attaching by matching email on a provider collision", async () => {
    mocks.linkWithPopup.mockRejectedValueOnce(
      Object.assign(new Error("collision"), {
        code: "auth/credential-already-in-use",
      })
    )
    const original = mocks.user
    await expect(linkGitHubSignIn(resolve)).rejects.toMatchObject({
      code: "auth/credential-already-in-use",
    })
    expect(mocks.user).toBe(original)
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
  })

  it("rejects a different account selected during existing-account proof", async () => {
    const original = mocks.user
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.user = user(["password"], "ditto-b")
      return original
    })
    await expect(linkGitHubSignIn(resolve)).rejects.toThrow()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
  })

  it("rejects a different account slot even with the same uid", async () => {
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.accountID = "account-b"
      return mocks.user
    })
    await expect(linkGitHubSignIn(resolve)).rejects.toThrow()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
  })

  it("requires a browser before any native Firebase sign-in, reauth or credential acquisition", async () => {
    mocks.native = true
    mocks.nativeCredential.mockRejectedValueOnce(
      Object.assign(new Error("already used"), {
        code: "auth/credential-already-in-use",
      })
    )
    await expect(linkGitHubSignIn(resolve)).rejects.toMatchObject({
      code: "auth/github-browser-required",
    })
    await expect(prepareGitHubSignInLink(resolve)).rejects.toMatchObject({
      code: "auth/github-browser-required",
    })
    await expect(removeGitHubSignIn(resolve)).rejects.toMatchObject({
      code: "auth/github-browser-required",
    })
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.nativeCredential).not.toHaveBeenCalled()
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
    expect(mocks.resetNative).not.toHaveBeenCalled()
    expect(mocks.unlink).not.toHaveBeenCalled()
  })

  it("does not reinterpret a GitHub repository connection as a login method", () => {
    expect(hasGitHubSignIn(user())).toBe(false)
    expect(hasGitHubSignIn(user(["github.com"]))).toBe(true)
  })
})

describe("removing GitHub sign-in", () => {
  it("treats an already-removed provider as a successful retry", async () => {
    mocks.user = user(["password"])
    await expect(removeGitHubSignIn(resolve)).resolves.toBeUndefined()
    expect(mocks.unlink).not.toHaveBeenCalled()
  })

  it("refuses to remove the final method or leave an unverified password as the only method", async () => {
    mocks.user = user(["github.com"])
    await expect(removeGitHubSignIn(resolve)).rejects.toMatchObject({
      code: "auth/last-sign-in-method",
    })
    const unverified = user(["github.com", "password"])
    Object.assign(unverified, { emailVerified: false })
    expect(canRemoveGitHubSignIn(unverified)).toBe(false)
    expect(mocks.unlink).not.toHaveBeenCalled()
  })

  it("does not count unknown or empty alternative provider records as a usable sign-in method", () => {
    expect(canRemoveGitHubSignIn(user(["github.com", "unknown.example"]))).toBe(
      false
    )
    expect(canRemoveGitHubSignIn(user(["github.com", "phone"]))).toBe(false)
    expect(canRemoveGitHubSignIn(user(["github.com", "microsoft.com"]))).toBe(
      false
    )
    expect(canRemoveGitHubSignIn(user(["github.com", "twitter.com"]))).toBe(
      true
    )
    const empty = user(["github.com", "google.com"])
    Object.assign(empty.providerData[1], { uid: "" })
    expect(canRemoveGitHubSignIn(empty)).toBe(false)
  })

  it("removes only the sign-in provider after proof when a verified alternative remains", async () => {
    mocks.user = user(["github.com", "password"])
    await removeGitHubSignIn(resolve)
    expect(mocks.unlink).toHaveBeenCalledWith(mocks.user, "github.com")
    expect(mocks.confirm.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.unlink.mock.invocationCallOrder[0]
    )
  })
})

describe("matching browser handoff", () => {
  it("preserves preview and staging environments without credentials or account ids in the URL", async () => {
    expect(gitHubSignInBrowserURL("https://api.heyditto.ai")).toBe(
      "https://app.heyditto.ai/github/setup"
    )
    expect(gitHubSignInBrowserURL("https://staging-api.heyditto.ai")).toBe(
      "https://staging-app.heyditto.ai/github/setup"
    )
    mocks.apiBase = "https://pr-3458-api.heyditto.ai"
    await openGitHubSignInInBrowser()
    expect(mocks.nativeBrowser).toHaveBeenCalledWith({
      url: "https://pr-3458-app.heyditto.ai/github/setup",
    })
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it("refuses unknown, local or credential-bearing API bases", async () => {
    for (const base of [
      "https://evil.test",
      "http://localhost:3400",
      "https://api.heyditto.ai.evil.test",
      "https://secret@api.heyditto.ai",
      "https://api.heyditto.ai/?token=secret",
    ])
      expect(gitHubSignInBrowserURL(base)).toBeNull()
    mocks.apiBase = "http://localhost:3400"
    await expect(openGitHubSignInInBrowser()).rejects.toMatchObject({
      code: "auth/github-browser-unavailable",
    })
    expect(mocks.nativeBrowser).not.toHaveBeenCalled()
  })
})
