import {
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
