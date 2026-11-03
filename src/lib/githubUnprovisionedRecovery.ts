import {
  type Auth,
  connectAuthEmulator,
  deleteUser,
  getAdditionalUserInfo,
  GithubAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  type OAuthCredential,
  signInWithCredential,
  type UserCredential,
} from "firebase/auth"
import { deleteApp, initializeApp } from "firebase/app"
import { getUserForAuth } from "@/api/getUser"
import { getActiveAccountID, getActiveAuth } from "@/lib/firebase"
import { DittoHTTPError } from "@/types/errors"

const RECOVERY_LIFETIME_MS = 5 * 60 * 1000

export type GitHubRecovery = {
  readonly uid: string
  readonly slot: string
  readonly auth: Auth
  readonly credential: OAuthCredential
  readonly expiresAt: number
}

function profileIsAbsent(result: Awaited<ReturnType<typeof getUserForAuth>>) {
  return result.err instanceof DittoHTTPError && result.err.status === 404
}

// A recovery grant exists only in memory and only for the actual newly-created
// identity returned by Firebase. A profile lookup failure is not proof of 404.
export async function prepareGitHubRecovery(
  result: UserCredential,
  slot: string,
  sourceAuth: Auth
): Promise<GitHubRecovery | null> {
  const user = result.user
  const credential = GithubAuthProvider.credentialFromResult(result)
  if (
    getAdditionalUserInfo(result)?.isNewUser !== true ||
    !credential ||
    user.email !== null ||
    user.isAnonymous ||
    user.providerData.length !== 1 ||
    user.providerData[0]?.providerId !== "github.com" ||
    sourceAuth.currentUser !== user ||
    getActiveAuth() !== sourceAuth ||
    getActiveAccountID() !== slot
  )
    return null
  const profile = await getUserForAuth(user)
  if (
    !profileIsAbsent(profile) ||
    sourceAuth.currentUser !== user ||
    getActiveAuth() !== sourceAuth ||
    getActiveAccountID() !== slot
  )
    return null
  return {
    uid: user.uid,
    slot,
    auth: sourceAuth,
    credential,
    expiresAt: Date.now() + RECOVERY_LIFETIME_MS,
  }
}

// Called only after the person confirms. Re-authenticate the same identity,
// re-check its provider and profile, and never sign out a different account.
export async function removeUnprovisionedGitHubIdentity(
  grant: GitHubRecovery
): Promise<void> {
  const matchesSlot = () =>
    getActiveAuth() === grant.auth && getActiveAccountID() === grant.slot
  if (!matchesSlot() || grant.auth.currentUser || Date.now() > grant.expiresAt)
    throw new Error("Recovery expired")
  // Never replace a normal account session while re-proving the candidate.
  const isolatedApp = initializeApp(
    grant.auth.app.options,
    `github-recovery-${crypto.randomUUID()}`
  )
  try {
    const isolatedAuth = initializeAuth(isolatedApp, {
      persistence: inMemoryPersistence,
    })
    const emulator = grant.auth.emulatorConfig
    if (emulator) {
      const port = emulator.port === null ? "" : `:${emulator.port}`
      connectAuthEmulator(
        isolatedAuth,
        `${emulator.protocol}://${emulator.host}${port}`,
        { disableWarnings: true }
      )
    }
    const result = await signInWithCredential(isolatedAuth, grant.credential)
    const user = result.user
    if (
      !matchesSlot() ||
      grant.auth.currentUser ||
      isolatedAuth.currentUser !== user ||
      user.uid !== grant.uid
    )
      throw new Error("Account changed")
    await user.reload()
    if (
      !matchesSlot() ||
      grant.auth.currentUser ||
      isolatedAuth.currentUser !== user ||
      user.email !== null ||
      user.isAnonymous ||
      user.providerData.length !== 1 ||
      user.providerData[0]?.providerId !== "github.com" ||
      Date.now() > grant.expiresAt
    )
      throw new Error("Account changed")
    const profile = await getUserForAuth(user)
    if (
      !profileIsAbsent(profile) ||
      !matchesSlot() ||
      grant.auth.currentUser ||
      isolatedAuth.currentUser !== user ||
      user.email !== null ||
      user.isAnonymous ||
      user.providerData.length !== 1 ||
      user.providerData[0]?.providerId !== "github.com" ||
      Date.now() > grant.expiresAt
    )
      throw new Error("Profile not confirmed absent")
    await deleteUser(user)
  } catch (error) {
    await deleteApp(isolatedApp).catch(() => {})
    throw error
  }
  // The Firebase identity has already been removed; teardown must not report
  // that deletion failed and encourage a misleading retry.
  await deleteApp(isolatedApp).catch(() => {})
}
