import { Capacitor } from "@capacitor/core"
import { InAppBrowser } from "@capacitor/inappbrowser"
import {
  GithubAuthProvider,
  linkWithPopup,
  unlink,
  type User,
} from "firebase/auth"
import {
  ActiveAccountChangedError,
  confirmCurrentAccount,
  type ResolveReauth,
} from "@/lib/authCredentials"
import { PROVIDER_GITHUB } from "@/lib/authProviders"
import { getActiveAccountID, getActiveAuth } from "@/lib/firebase"
import { getAPIBaseURL } from "@/firebaseConfig"
import { serviceURL } from "@/lib/previewEnvironment"

/** Only known matching environments may receive the browser handoff. No tokens. */
export function gitHubSignInBrowserURL(
  apiBase = getAPIBaseURL()
): string | null {
  let api: URL
  try {
    api = new URL(apiBase)
  } catch {
    return null
  }
  if (
    api.protocol !== "https:" ||
    api.username ||
    api.password ||
    api.port ||
    api.search ||
    api.hash ||
    api.pathname !== "/"
  )
    return null
  if (api.hostname === "staging-api.heyditto.ai")
    return "https://staging-app.heyditto.ai/github/setup"
  if (
    api.hostname !== "api.heyditto.ai" &&
    !/^pr-[1-9]\d*-api\.heyditto\.ai$/.test(api.hostname)
  )
    return null
  return serviceURL("app", "/github/setup", api.hostname)
}

export async function openGitHubSignInInBrowser(): Promise<void> {
  const url = gitHubSignInBrowserURL()
  if (!url)
    throw Object.assign(new Error("No matching browser environment"), {
      code: "auth/github-browser-unavailable",
    })
  await InAppBrowser.openInExternalBrowser({ url })
}

function requireWebCredentialManagement() {
  // The installed Android OAuth handler signs into native Firebase even with
  // skipNativeAuth:true, which can create another UID before a JS link. Keep
  // this new management flow in the matching browser; normal native sign-in
  // stays independent.
  if (Capacitor.isNativePlatform())
    throw Object.assign(new Error("Manage GitHub sign-in in a browser"), {
      code: "auth/github-browser-required",
    })
}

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
        : ["google.com", "apple.com", "twitter.com"].includes(
            provider.providerId
          ) && !!provider.uid
    )
  )
}

/** Both the existing Ditto account and the GitHub account must be proved. */
export async function prepareGitHubSignInLink(
  resolveReauth: ResolveReauth
): Promise<() => Promise<void>> {
  requireWebCredentialManagement()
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
    await user.reload()
    assertSameAccount()
    if (hasGitHubSignIn(user)) return
    requireWebCredentialManagement()
    // Firebase enforces provider identity uniqueness. A same-email collision
    // is not permission to merge accounts or switch the active Ditto identity.
    const provider = new GithubAuthProvider()
    provider.addScope("user:email")
    await linkWithPopup(user, provider)
    assertSameAccount()
    await user.reload()
    assertSameAccount()
    await user.getIdToken(true)
  }
}

export async function linkGitHubSignIn(
  resolveReauth: ResolveReauth
): Promise<void> {
  requireWebCredentialManagement()
  const link = await prepareGitHubSignInLink(resolveReauth)
  await link()
}

export async function removeGitHubSignIn(
  resolveReauth: ResolveReauth
): Promise<void> {
  requireWebCredentialManagement()
  const accountID = getActiveAccountID()
  const user = await confirmCurrentAccount(resolveReauth)
  await user.reload()
  if (
    getActiveAccountID() !== accountID ||
    getActiveAuth().currentUser?.uid !== user.uid
  ) {
    throw new ActiveAccountChangedError()
  }
  if (!hasGitHubSignIn(user)) return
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
