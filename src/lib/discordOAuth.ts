export const DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE = "discord-oauth-callback"
export const DISCORD_APPLICATION_ID = "1533995187397722212"
export const DISCORD_BOT_PERMISSIONS = "536939520"
export const DISCORD_WEB_CALLBACK_PATH = "/discord/callback"
export const DISCORD_NATIVE_HTTPS_CALLBACK_ORIGIN =
  "https://assistant.heyditto.ai"
export const DISCORD_NATIVE_HTTPS_CALLBACK_URL = `${DISCORD_NATIVE_HTTPS_CALLBACK_ORIGIN}${DISCORD_WEB_CALLBACK_PATH}`
export const DISCORD_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const DISCORD_NATIVE_CALLBACK_HOST = "discord"
export const DISCORD_NATIVE_CALLBACK_PATH = "/callback"

/**
 * A redirect-free guild install URL for adding the Ditto bot or refreshing its
 * permissions. Unlike the account-linking flow, this is safe to copy and share:
 * Discord opens its native server picker and does not need one of our callback
 * URLs to be allowlisted first.
 *
 * Keep the permission integer paired with backend/pkg/services/discord/oauth.go:
 * View Channel + Send Messages + Read Message History + Manage Webhooks.
 */
export function discordBotInviteURL(): string {
  const query = new URLSearchParams({
    client_id: DISCORD_APPLICATION_ID,
    integration_type: "0",
    permissions: DISCORD_BOT_PERMISSIONS,
    scope: "bot applications.commands",
  })
  return `https://discord.com/oauth2/authorize?${query.toString()}`
}

/** True only for the actionable webhook-permission failure returned by Ditto. */
export function isDiscordWebhookPermissionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "")
  return /manage webhooks|can't manage webhooks/i.test(message)
}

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
