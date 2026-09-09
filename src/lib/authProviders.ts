import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor } from "@capacitor/core"
import {
  type AuthCredential,
  type AuthProvider,
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  TwitterAuthProvider,
} from "firebase/auth"

export const PROVIDER_GOOGLE = "google.com"
export const PROVIDER_APPLE = "apple.com"
export const PROVIDER_GITHUB = "github.com"
export const PROVIDER_TWITTER = "twitter.com"

export type FederatedProviderID =
  | typeof PROVIDER_GOOGLE
  | typeof PROVIDER_APPLE
  | typeof PROVIDER_GITHUB
  | typeof PROVIDER_TWITTER

const PROVIDER_LABELS: Record<FederatedProviderID, string> = {
  [PROVIDER_GOOGLE]: "Google",
  [PROVIDER_APPLE]: "Apple",
  [PROVIDER_GITHUB]: "GitHub",
  [PROVIDER_TWITTER]: "X",
}

export function isFederatedProviderID(
  providerID: string
): providerID is FederatedProviderID {
  return providerID in PROVIDER_LABELS
}

/**
 * Human-readable provider name. Falls back to the raw id so an unexpected
 * provider still renders something rather than "undefined".
 */
export function providerLabel(providerID: string): string {
  return isFederatedProviderID(providerID)
    ? PROVIDER_LABELS[providerID]
    : providerID
}

/** Provider instance for the web popup flows. */
export function webProviderFor(providerID: FederatedProviderID): AuthProvider {
  switch (providerID) {
    case PROVIDER_GOOGLE:
      return new GoogleAuthProvider()
    case PROVIDER_GITHUB:
      return new GithubAuthProvider()
    case PROVIDER_TWITTER:
      return new TwitterAuthProvider()
    case PROVIDER_APPLE: {
      const provider = new OAuthProvider(PROVIDER_APPLE)
      provider.addScope("email")
      provider.addScope("name")
      return provider
    }
  }
}

/**
 * Clears the native plugin's own Firebase session.
 *
 * `FirebaseAuthentication` is a singleton shared by every Ditto account slot,
 * so a stale native session leaks between accounts. Mirrors the reset
 * `useAuth` performs around sign-out.
 */
export async function resetNativeAuthBridge(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await FirebaseAuthentication.signOut()
  } catch {
    // A bridge with no session throws; that is the state we wanted anyway.
  }
}

function missingCredentialError(providerID: FederatedProviderID): Error {
  return new Error(
    `${providerLabel(providerID)} did not return a credential that can be bridged into the Firebase JS SDK.`
  )
}

/**
 * Runs the native provider flow and returns a credential for the JS SDK.
 *
 * Mirrors the per-provider quirks in Login.tsx: Google skips native auth and
 * bridges its tokens by hand, GitHub only populates its access token after the
 * native sign-in completes, Twitter is OAuth 1.0a and needs the token *and* its
 * secret, and Apple needs the raw nonce alongside the ID token.
 */
export async function acquireNativeOAuthCredential(
  providerID: FederatedProviderID
): Promise<AuthCredential> {
  switch (providerID) {
    case PROVIDER_GOOGLE: {
      const result = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        useCredentialManager:
          Capacitor.getPlatform() === "android" ? false : undefined,
      })
      const idToken = result.credential?.idToken?.trim()
      const accessToken = result.credential?.accessToken?.trim()
      if (!idToken && !accessToken) throw missingCredentialError(providerID)
      return GoogleAuthProvider.credential(idToken, accessToken)
    }
    case PROVIDER_GITHUB: {
      const result = await FirebaseAuthentication.signInWithGithub({
        skipNativeAuth: false,
        scopes: ["user:email"],
      })
      const accessToken = result.credential?.accessToken?.trim()
      if (!accessToken) throw missingCredentialError(providerID)
      return GithubAuthProvider.credential(accessToken)
    }
    case PROVIDER_TWITTER: {
      const result = await FirebaseAuthentication.signInWithTwitter()
      const accessToken = result.credential?.accessToken
      const secret = result.credential?.secret
      if (!accessToken || !secret) throw missingCredentialError(providerID)
      return TwitterAuthProvider.credential(accessToken, secret)
    }
    case PROVIDER_APPLE: {
      const result = await FirebaseAuthentication.signInWithApple({
        scopes: ["email", "name"],
      })
      const idToken = result.credential?.idToken
      if (!idToken) throw missingCredentialError(providerID)
      return new OAuthProvider(PROVIDER_APPLE).credential({
        idToken,
        rawNonce: result.credential?.nonce,
      })
    }
  }
}
