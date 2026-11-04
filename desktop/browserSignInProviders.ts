/**
 * Providers the desktop app signs in with through the default browser, keyed
 * by the name the renderer passes and valued by their Firebase provider id.
 * Kept free of Node imports so the preload can publish the list: a hosted
 * renderer newer than the installed shell reads it to hide a provider this
 * shell would refuse.
 */
export const BROWSER_SIGN_IN_PROVIDERS = {
  google: "google.com",
  apple: "apple.com",
  github: "github.com",
  twitter: "twitter.com",
  microsoft: "microsoft.com",
} as const

export type BrowserSignInProvider = keyof typeof BROWSER_SIGN_IN_PROVIDERS
