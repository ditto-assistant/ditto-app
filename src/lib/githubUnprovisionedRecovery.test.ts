import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  profile: vi.fn(),
  additional: vi.fn(),
  credential: vi.fn(),
  signIn: vi.fn(),
  deleteUser: vi.fn(),
  deleteApp: vi.fn(),
  isolatedAuth: { currentUser: null as unknown },
  activeAuth: null as unknown,
  slot: "default",
}))

vi.mock("@/api/getUser", () => ({ getUserForAuth: mocks.profile }))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => mocks.activeAuth,
  getActiveAccountID: () => mocks.slot,
}))
vi.mock("firebase/auth", () => ({
  connectAuthEmulator: vi.fn(),
  getAdditionalUserInfo: mocks.additional,
  GithubAuthProvider: { credentialFromResult: mocks.credential },
  initializeAuth: () => mocks.isolatedAuth,
  inMemoryPersistence: {},
  signInWithCredential: mocks.signIn,
  deleteUser: mocks.deleteUser,
}))
vi.mock("firebase/app", () => ({
  initializeApp: () => ({}),
  deleteApp: mocks.deleteApp,
}))

import {
  prepareGitHubRecovery,
  removeUnprovisionedGitHubIdentity,
} from "./githubUnprovisionedRecovery"

describe("new GitHub identity recovery", () => {
  const user = {
    uid: "new-github",
    email: null,
    isAnonymous: false,
    providerData: [{ providerId: "github.com" }],
    reload: vi.fn(),
  }
  const auth = {
    currentUser: user as typeof user | null,
    signOut: vi.fn(),
    app: { options: {} },
    emulatorConfig: null,
  }
  const result = { user } as never
  const notFound = () => ({ err: new DittoHTTPError(404, "not found") })

  beforeEach(() => {
    vi.clearAllMocks()
    user.email = null
    user.isAnonymous = false
    user.providerData = [{ providerId: "github.com" }]
    user.reload.mockResolvedValue(undefined)
    auth.currentUser = user
    auth.signOut.mockImplementation(async () => {
      auth.currentUser = null
    })
    mocks.activeAuth = auth
    mocks.slot = "default"
    mocks.isolatedAuth.currentUser = null
    mocks.profile.mockResolvedValue(notFound())
    mocks.additional.mockReturnValue({ isNewUser: true })
    mocks.credential.mockReturnValue({ providerId: "github.com" })
    mocks.signIn.mockImplementation(async () => {
      mocks.isolatedAuth.currentUser = user
      return { user }
    })
    mocks.deleteUser.mockResolvedValue(undefined)
    mocks.deleteApp.mockResolvedValue(undefined)
  })

  it("removes only the newly created identity after a second 404 and explicit confirmation", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    expect(grant).not.toBeNull()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
    auth.currentUser = null
    await removeUnprovisionedGitHubIdentity(grant!)
    expect(mocks.profile).toHaveBeenCalledTimes(2)
    expect(mocks.deleteUser).toHaveBeenCalledOnce()
    expect(mocks.deleteUser).toHaveBeenCalledWith(user)
    expect(auth.currentUser).toBeNull()
    expect(mocks.deleteApp).toHaveBeenCalledOnce()
  })

  it.each([false, undefined])(
    "never offers cleanup when new-user status is %s",
    async (isNewUser) => {
      mocks.additional.mockReturnValue({ isNewUser })
      expect(
        await prepareGitHubRecovery(result, "default", auth as never)
      ).toBeNull()
      expect(mocks.deleteUser).not.toHaveBeenCalled()
    }
  )

  it.each([401, 500])(
    "does not treat profile error %s as an absent profile",
    async (status) => {
      mocks.profile.mockResolvedValue({
        err: new DittoHTTPError(status, "error"),
      })
      expect(
        await prepareGitHubRecovery(result, "default", auth as never)
      ).toBeNull()
      expect(mocks.deleteUser).not.toHaveBeenCalled()
    }
  )

  it("refuses deletion if a profile appears before confirmation", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    mocks.profile.mockResolvedValue({ ok: { userID: user.uid } })
    await expect(removeUnprovisionedGitHubIdentity(grant!)).rejects.toThrow()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
  })

  it("preserves the recovery failure if isolated app teardown also fails", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    mocks.signIn.mockRejectedValueOnce(new Error("recovery failure"))
    mocks.deleteApp.mockRejectedValueOnce(new Error("teardown failure"))
    await expect(removeUnprovisionedGitHubIdentity(grant!)).rejects.toThrow(
      "recovery failure"
    )
    expect(mocks.deleteUser).not.toHaveBeenCalled()
  })

  it("reports successful removal even if isolated app teardown fails", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    mocks.deleteApp.mockRejectedValueOnce(new Error("teardown failure"))
    await expect(
      removeUnprovisionedGitHubIdentity(grant!)
    ).resolves.toBeUndefined()
    expect(mocks.deleteUser).toHaveBeenCalledWith(user)
  })

  it("refuses deletion when the active account slot changes", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    mocks.slot = "different"
    await expect(removeUnprovisionedGitHubIdentity(grant!)).rejects.toThrow()
    expect(mocks.signIn).not.toHaveBeenCalled()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
  })

  it("refuses deletion when a second provider is attached", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    user.reload.mockImplementation(async () => {
      user.providerData.push({ providerId: "google.com" })
    })
    await expect(removeUnprovisionedGitHubIdentity(grant!)).rejects.toThrow()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
  })

  it("refuses a grant after it expires", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    await expect(
      removeUnprovisionedGitHubIdentity({
        ...grant!,
        expiresAt: Date.now() - 1,
      })
    ).rejects.toThrow()
    expect(mocks.signIn).not.toHaveBeenCalled()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
  })

  it("does not delete or sign out a different identity returned during confirmation", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    const other = { ...user, uid: "different" }
    mocks.signIn.mockImplementation(async () => {
      mocks.isolatedAuth.currentUser = other
      return { user: other }
    })
    await expect(removeUnprovisionedGitHubIdentity(grant!)).rejects.toThrow()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it("does not overwrite or delete when a normal account signs in during recovery", async () => {
    const grant = await prepareGitHubRecovery(result, "default", auth as never)
    auth.currentUser = null
    const existingUser = { ...user, uid: "existing" }
    mocks.signIn.mockImplementation(async () => {
      mocks.isolatedAuth.currentUser = user
      auth.currentUser = existingUser
      return { user }
    })
    await expect(removeUnprovisionedGitHubIdentity(grant!)).rejects.toThrow()
    expect(auth.currentUser).toBe(existingUser)
    expect(mocks.deleteUser).not.toHaveBeenCalled()
    expect(auth.signOut).not.toHaveBeenCalled()
  })
})
