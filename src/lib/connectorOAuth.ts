import { Capacitor } from "@capacitor/core"
import {
  DISCORD_NATIVE_HTTPS_CALLBACK_URL,
  parseDiscordOAuthCallbackURL,
} from "./discordOAuth"
import {
  parseSlackOAuthCallbackURL,
  SLACK_NATIVE_HTTPS_CALLBACK_URL,
} from "./slackOAuth"

const KEY_PREFIX = "connector-oauth:"
const NATIVE_KEY_PREFIX = "connector-oauth-native:"
// The backend expires encrypted challenges after ten minutes.
const NATIVE_PENDING_TTL = 10 * 60_000

const nativeProviders = {
  slack: {
    redirectUri: SLACK_NATIVE_HTTPS_CALLBACK_URL,
    authorizeEndpoint: "https://slack.com/oauth/v2/authorize",
    parseCallback: parseSlackOAuthCallbackURL,
  },
  discord: {
    redirectUri: DISCORD_NATIVE_HTTPS_CALLBACK_URL,
    authorizeEndpoint: "https://discord.com/oauth2/authorize",
    parseCallback: parseDiscordOAuthCallbackURL,
  },
}

type NativeProvider = keyof typeof nativeProviders

export interface PendingConnectorOAuth {
  /** The backend's AES-encrypted challenge state (opaque). */
  state: string
}

export function connectorOAuthCallbackPath(provider: string): string {
  return `/connect/oauth/${encodeURIComponent(provider)}`
}

export function usesNativeConnectorOAuth(
  provider: string
): provider is NativeProvider {
  return (
    Capacitor.isNativePlatform() &&
    (provider === "slack" || provider === "discord")
  )
}

export function connectorOAuthRedirectUri(provider: string): string {
  if (usesNativeConnectorOAuth(provider)) {
    return nativeProviders[provider].redirectUri
  }
  return window.location.origin + connectorOAuthCallbackPath(provider)
}

export function savePendingNativeConnectorOAuth(
  provider: NativeProvider,
  authorizationURL: string,
  pending: PendingConnectorOAuth
): void {
  const url = new URL(authorizationURL)
  const config = nativeProviders[provider]
  const oauthState = url.searchParams.get("state")
  if (
    url.origin + url.pathname !== config.authorizeEndpoint ||
    url.searchParams.get("redirect_uri") !== config.redirectUri ||
    !oauthState
  ) {
    throw new Error("Invalid native connector authorization URL")
  }
  // The encrypted challenge is bound to the signed-in user on the server.
  // Keep it in the app's WebView so a return after process death can finish.
  localStorage.setItem(
    NATIVE_KEY_PREFIX + provider,
    JSON.stringify({
      ...pending,
      oauthState,
      expiresAt: Date.now() + NATIVE_PENDING_TTL,
    })
  )
}

function readPendingNativeConnectorOAuth(
  provider: NativeProvider,
  oauthState: string,
  consume: boolean
): PendingConnectorOAuth | null {
  if (!oauthState) return null
  try {
    const key = NATIVE_KEY_PREFIX + provider
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const pending = JSON.parse(raw)
    if (
      typeof pending?.state !== "string" ||
      typeof pending.expiresAt !== "number" ||
      pending.expiresAt <= Date.now()
    ) {
      localStorage.removeItem(key)
      return null
    }
    if (pending.oauthState !== oauthState) return null
    if (consume) localStorage.removeItem(key)
    return { state: pending.state }
  } catch {
    return null
  }
}

/** Route only callbacks for a pending history authorization on this device. */
export function nativeConnectorOAuthReturnPath(url: string): string | null {
  for (const provider of ["slack", "discord"] as const) {
    const callback = nativeProviders[provider].parseCallback(url)
    if (
      !callback?.state ||
      (!callback.code && !callback.error) ||
      !readPendingNativeConnectorOAuth(provider, callback.state, false)
    ) {
      continue
    }
    const search = new URLSearchParams({ state: callback.state })
    if (callback.code) search.set("code", callback.code)
    if (callback.error) search.set("error", callback.error)
    return `${connectorOAuthCallbackPath(provider)}?${search}`
  }
  return null
}

export function savePendingConnectorOAuth(
  provider: string,
  pending: PendingConnectorOAuth
): void {
  try {
    sessionStorage.setItem(KEY_PREFIX + provider, JSON.stringify(pending))
  } catch {
    // Storage unavailable (private mode): the callback will show a clear
    // "start over" error rather than half-connecting.
  }
}

/** Reads AND clears the pending state — it is single-use by design. */
export function takePendingConnectorOAuth(
  provider: string,
  oauthState = ""
): PendingConnectorOAuth | null {
  if (usesNativeConnectorOAuth(provider)) {
    return readPendingNativeConnectorOAuth(provider, oauthState, true)
  }
  try {
    const raw = sessionStorage.getItem(KEY_PREFIX + provider)
    sessionStorage.removeItem(KEY_PREFIX + provider)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as PendingConnectorOAuth).state === "string"
    ) {
      return parsed as PendingConnectorOAuth
    }
    return null
  } catch {
    return null
  }
}

// --- Completed-exchange marker -------------------------------------------
//
// The pending state above is single-use, so a SECOND load of the same callback
// URL finds nothing and can only report "incomplete or expired" — even when the
// first load already completed the connection. That is a lie the user cannot
// distinguish from a real failure, and it is exactly what a reload of the
// callback URL produced. Recording the `?code` we successfully exchanged lets a
// repeat load recognise its own finished work and show the truth instead.
//
// Keyed by provider and matched against the code, so a genuinely stale or
// re-used authorization link (a different code, or none) still fails loudly.

const DONE_PREFIX = "connector-oauth-done:"

export function markConnectorOAuthComplete(
  provider: string,
  code: string
): void {
  try {
    sessionStorage.setItem(DONE_PREFIX + provider, code)
  } catch {
    // Storage unavailable: a repeat load just shows the "start over" error,
    // which is the pre-existing behaviour.
  }
}

/** True when `code` is the exact authorization this tab already exchanged. */
export function wasConnectorOAuthCompleted(
  provider: string,
  code: string
): boolean {
  if (!code) return false
  try {
    return sessionStorage.getItem(DONE_PREFIX + provider) === code
  } catch {
    return false
  }
}
