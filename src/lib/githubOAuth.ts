export const GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE = "github-oauth-callback"
export const GITHUB_WEB_CALLBACK_PATH = "/github/callback"
export const GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN =
  "https://assistant.heyditto.ai"
export const GITHUB_NATIVE_HTTPS_CALLBACK_URL = `${GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN}${GITHUB_WEB_CALLBACK_PATH}`
export const GITHUB_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const GITHUB_NATIVE_CALLBACK_HOST = "github"
export const GITHUB_NATIVE_CALLBACK_PATH = "/callback"

export type GitHubOAuthCallbackParams = {
  code: string | null
  state: string | null
  error: string | null
}

export function getGitHubRedirectUri(isNative: boolean, origin: string) {
  return isNative
    ? GITHUB_NATIVE_HTTPS_CALLBACK_URL
    : `${origin}${GITHUB_WEB_CALLBACK_PATH}`
}

export function parseGitHubOAuthCallbackURL(
  rawURL: string
): GitHubOAuthCallbackParams | null {
  try {
    const url = new URL(rawURL)
    const isHostedCallback =
      url.protocol === "https:" &&
      url.origin === GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN &&
      url.pathname === GITHUB_WEB_CALLBACK_PATH
    const isNativeSchemeCallback =
      url.protocol === `${GITHUB_NATIVE_CALLBACK_SCHEME}:` &&
      url.hostname === GITHUB_NATIVE_CALLBACK_HOST &&
      url.pathname === GITHUB_NATIVE_CALLBACK_PATH

    if (!isHostedCallback && !isNativeSchemeCallback) return null

    return {
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      error: url.searchParams.get("error"),
    }
  } catch {
    return null
  }
}

export function createGitHubNativeCallbackURL(search: string) {
  if (!search) {
    return `${GITHUB_NATIVE_CALLBACK_SCHEME}://${GITHUB_NATIVE_CALLBACK_HOST}${GITHUB_NATIVE_CALLBACK_PATH}`
  }
  const query = search.startsWith("?") ? search : `?${search}`
  return `${GITHUB_NATIVE_CALLBACK_SCHEME}://${GITHUB_NATIVE_CALLBACK_HOST}${GITHUB_NATIVE_CALLBACK_PATH}${query}`
}
