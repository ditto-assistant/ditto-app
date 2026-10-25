import { Capacitor } from "@capacitor/core"
import {
  GithubAuthProvider,
  linkWithCredential,
  linkWithPopup,
  unlink,
  type User,
} from "firebase/auth"
import {
  ActiveAccountChangedError,
  confirmCurrentAccount,
  type ResolveReauth,
} from "@/lib/authCredentials"
import {
  acquireNativeOAuthCredential,
  PROVIDER_GITHUB,
  resetNativeAuthBridge,
} from "@/lib/authProviders"
import { getActiveAccountID, getActiveAuth } from "@/lib/firebase"

/** A repository connection never counts as a sign-in credential. */
export function hasGitHubSignIn(user: User | null): boolean {
  return !!user?.providerData.some(
    (provider) => provider.providerId === PROVIDER_GITHUB
  )
}

export function canRemoveGitHubSignIn(user: User | null): boolean {
  return (
    hasGitHubSignIn(user) &&
    !!user?.providerData.some((provider) =>
      provider.providerId === "password"
        ? !!user.email && user.emailVerified
        : ["google.com", "apple.com", "microsoft.com", "phone"].includes(
            provider.providerId
          ) && !!provider.uid
    )
  )
}

/** Both the existing Ditto account and the GitHub account must be proved. */
export async function prepareGitHubSignInLink(
  resolveReauth: ResolveReauth
): Promise<() => Promise<void>> {
  const accountID = getActiveAccountID()
  const user = await confirmCurrentAccount(resolveReauth)
  const assertSameAccount = () => {
    if (
      getActiveAccountID() !== accountID ||
      getActiveAuth().currentUser?.uid !== user.uid
    ) {
      throw new ActiveAccountChangedError()
    }
  }
  assertSameAccount()
  const confirmedAt = Date.now()
  let used = false
  return async () => {
    assertSameAccount()
    if (used || Date.now() - confirmedAt > 5 * 60_000) {
      throw Object.assign(new Error("Account proof expired"), {
        code: "auth/requires-recent-login",
      })
    }
    used = true
    if (hasGitHubSignIn(user)) return
    if (Capacitor.isNativePlatform()) {
      await resetNativeAuthBridge()
      try {
        const credential = await acquireNativeOAuthCredential(PROVIDER_GITHUB)
        assertSameAccount()
        await linkWithCredential(user, credential)
      } finally {
        await resetNativeAuthBridge()
      }
    } else {
      // Firebase enforces provider identity uniqueness. A same-email collision
      // is not permission to merge accounts or switch the active Ditto identity.
      const provider = new GithubAuthProvider()
      provider.addScope("user:email")
      await linkWithPopup(user, provider)
    }
    assertSameAccount()
    await user.reload()
    assertSameAccount()
    await user.getIdToken(true)
  }
}

export async function linkGitHubSignIn(
  resolveReauth: ResolveReauth
): Promise<void> {
  const link = await prepareGitHubSignInLink(resolveReauth)
  await link()
}

export async function removeGitHubSignIn(
  resolveReauth: ResolveReauth
): Promise<void> {
  const accountID = getActiveAccountID()
  const user = await confirmCurrentAccount(resolveReauth)
  await user.reload()
  if (
    getActiveAccountID() !== accountID ||
    getActiveAuth().currentUser?.uid !== user.uid
  ) {
    throw new ActiveAccountChangedError()
  }
  if (!canRemoveGitHubSignIn(user)) {
    throw Object.assign(new Error("Another sign-in method is required"), {
      code: "auth/last-sign-in-method",
    })
  }
  if (
    getActiveAccountID() !== accountID ||
    getActiveAuth().currentUser?.uid !== user.uid
  ) {
    throw new ActiveAccountChangedError()
  }
  await unlink(user, PROVIDER_GITHUB)
  if (
    getActiveAccountID() !== accountID ||
    getActiveAuth().currentUser?.uid !== user.uid
  ) {
    throw new ActiveAccountChangedError()
  }
  await user.reload()
  await user.getIdToken(true)
}
