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
}))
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
  hasGitHubSignIn,
  linkGitHubSignIn,
  prepareGitHubSignInLink,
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
  mocks.confirm.mockImplementation(async () => mocks.user)
})
const resolve = vi.fn()

describe("explicit GitHub sign-in linking", () => {
  it("does not authorize until the fresh proof continuation is invoked and never reuses it", async () => {
    const authorize = await prepareGitHubSignInLink(resolve)
    expect(mocks.linkWithPopup).not.toHaveBeenCalled()
    await authorize()
    await expect(authorize()).rejects.toMatchObject({
      code: "auth/requires-recent-login",
    })
    expect(mocks.linkWithPopup).toHaveBeenCalledTimes(1)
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

  it("clears the native singleton bridge and never links a credential after switching account", async () => {
    mocks.native = true
    mocks.nativeCredential.mockImplementationOnce(async () => {
      mocks.user = user(["password"], "ditto-b")
      return { providerId: "github.com" }
    })
    await expect(linkGitHubSignIn(resolve)).rejects.toThrow()
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
    expect(mocks.resetNative).toHaveBeenCalledTimes(2)
  })

  it("does not reinterpret a GitHub repository connection as a login method", () => {
    expect(hasGitHubSignIn(user())).toBe(false)
    expect(hasGitHubSignIn(user(["github.com"]))).toBe(true)
  })
})

describe("removing GitHub sign-in", () => {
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
