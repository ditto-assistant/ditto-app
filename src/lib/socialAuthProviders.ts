import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  TwitterAuthProvider,
} from "firebase/auth"

export const GOOGLE_ACCOUNT_SELECTION_PARAMETERS = {
  prompt: "select_account",
} as const

export const GITHUB_ACCOUNT_SELECTION_PARAMETERS = {
  prompt: "select_account",
} as const

export const TWITTER_ACCOUNT_SELECTION_PARAMETERS = {
  force_login: "true",
} as const

export function createGoogleSignInProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters(GOOGLE_ACCOUNT_SELECTION_PARAMETERS)
  return provider
}

export function createGithubSignInProvider(): GithubAuthProvider {
  const provider = new GithubAuthProvider()
  provider.setCustomParameters(GITHUB_ACCOUNT_SELECTION_PARAMETERS)
  return provider
}

export function createTwitterSignInProvider(): TwitterAuthProvider {
  const provider = new TwitterAuthProvider()
  provider.setCustomParameters(TWITTER_ACCOUNT_SELECTION_PARAMETERS)
  return provider
}

export function createAppleSignInProvider(): OAuthProvider {
  const provider = new OAuthProvider("apple.com")
  provider.addScope("email")
  provider.addScope("name")
  return provider
}
