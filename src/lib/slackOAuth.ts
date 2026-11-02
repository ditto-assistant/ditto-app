export const SLACK_OAUTH_CALLBACK_MESSAGE_TYPE = "slack-oauth-callback"
export const SLACK_WEB_CALLBACK_PATH = "/slack/callback"
export const SLACK_NATIVE_HTTPS_CALLBACK_ORIGIN =
  "https://assistant.heyditto.ai"
export const SLACK_NATIVE_HTTPS_CALLBACK_URL = `${SLACK_NATIVE_HTTPS_CALLBACK_ORIGIN}${SLACK_WEB_CALLBACK_PATH}`
export const SLACK_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const SLACK_NATIVE_CALLBACK_HOST = "slack"
export const SLACK_NATIVE_CALLBACK_PATH = "/callback"

export type SlackOAuthCallbackParams = {
  code: string | null
  state: string | null
  error: string | null
}

export function getSlackRedirectUri(isNative: boolean, origin: string) {
  return isNative
    ? SLACK_NATIVE_HTTPS_CALLBACK_URL
    : `${origin}${SLACK_WEB_CALLBACK_PATH}`
}

export function parseSlackOAuthCallbackURL(
  rawURL: string
): SlackOAuthCallbackParams | null {
  try {
    const url = new URL(rawURL)
    const isHostedCallback =
      url.protocol === "https:" &&
      url.origin === SLACK_NATIVE_HTTPS_CALLBACK_ORIGIN &&
      url.pathname === SLACK_WEB_CALLBACK_PATH
    const isNativeSchemeCallback =
      url.protocol === `${SLACK_NATIVE_CALLBACK_SCHEME}:` &&
      url.hostname === SLACK_NATIVE_CALLBACK_HOST &&
      url.pathname === SLACK_NATIVE_CALLBACK_PATH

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

export function createSlackNativeCallbackURL(search: string) {
  if (!search) {
    return `${SLACK_NATIVE_CALLBACK_SCHEME}://${SLACK_NATIVE_CALLBACK_HOST}${SLACK_NATIVE_CALLBACK_PATH}`
  }
  const query = search.startsWith("?") ? search : `?${search}`
  return `${SLACK_NATIVE_CALLBACK_SCHEME}://${SLACK_NATIVE_CALLBACK_HOST}${SLACK_NATIVE_CALLBACK_PATH}${query}`
}
