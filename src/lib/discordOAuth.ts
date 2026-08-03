export const DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE = "discord-oauth-callback"
export const DISCORD_WEB_CALLBACK_PATH = "/discord/callback"
export const DISCORD_NATIVE_HTTPS_CALLBACK_ORIGIN =
  "https://assistant.heyditto.ai"
export const DISCORD_NATIVE_HTTPS_CALLBACK_URL = `${DISCORD_NATIVE_HTTPS_CALLBACK_ORIGIN}${DISCORD_WEB_CALLBACK_PATH}`
export const DISCORD_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const DISCORD_NATIVE_CALLBACK_HOST = "discord"
export const DISCORD_NATIVE_CALLBACK_PATH = "/callback"

export type DiscordOAuthCallbackParams = {
  code: string | null
  state: string | null
  error: string | null
}

export function getDiscordRedirectUri(isNative: boolean, origin: string) {
  return isNative
    ? DISCORD_NATIVE_HTTPS_CALLBACK_URL
    : `${origin}${DISCORD_WEB_CALLBACK_PATH}`
}

export function parseDiscordOAuthCallbackURL(
  rawURL: string
): DiscordOAuthCallbackParams | null {
  try {
    const url = new URL(rawURL)
    const isHostedCallback =
      url.protocol === "https:" &&
      url.origin === DISCORD_NATIVE_HTTPS_CALLBACK_ORIGIN &&
      url.pathname === DISCORD_WEB_CALLBACK_PATH
    const isNativeSchemeCallback =
      url.protocol === `${DISCORD_NATIVE_CALLBACK_SCHEME}:` &&
      url.hostname === DISCORD_NATIVE_CALLBACK_HOST &&
      url.pathname === DISCORD_NATIVE_CALLBACK_PATH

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

export function createDiscordNativeCallbackURL(search: string) {
  if (!search) {
    return `${DISCORD_NATIVE_CALLBACK_SCHEME}://${DISCORD_NATIVE_CALLBACK_HOST}${DISCORD_NATIVE_CALLBACK_PATH}`
  }
  const query = search.startsWith("?") ? search : `?${search}`
  return `${DISCORD_NATIVE_CALLBACK_SCHEME}://${DISCORD_NATIVE_CALLBACK_HOST}${DISCORD_NATIVE_CALLBACK_PATH}${query}`
}
