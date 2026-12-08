import { Capacitor } from "@capacitor/core"
import {
  DISCORD_NATIVE_HTTPS_CALLBACK_URL,
  parseDiscordOAuthCallbackURL,
} from "./discordOAuth"
import {
  parseSlackOAuthCallbackURL,
  SLACK_NATIVE_HTTPS_CALLBACK_URL,
} from "./slackOAuth"
import { shareableAppOrigin } from "./spaceLink"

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
  /** Set when the authorize page was opened in a pop-out (see below). */
  popup?: true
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

export function isBundledDesktopOrigin(): boolean {
  return (
    typeof window !== "undefined" &&
    !Capacitor.isNativePlatform() &&
    !/^https?:\/\//i.test(window.location.origin)
  )
}

export function usesDesktopOAuthBridge(): boolean {
  return (
    isBundledDesktopOrigin() && Boolean(window.dittoDesktop?.oauth?.authorize)
  )
}

export function connectorOAuthRedirectUri(provider: string): string {
  if (usesNativeConnectorOAuth(provider)) {
    return nativeProviders[provider].redirectUri
  }
  if (isBundledDesktopOrigin()) {
    if (provider === "slack" || provider === "discord") {
      return nativeProviders[provider].redirectUri
    }
    return shareableAppOrigin() + connectorOAuthCallbackPath(provider)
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
    // This tab's own trip from here on: a pop-out it once was (a callback
    // that could not close itself) must not route this one as a pop-out.
    sessionStorage.removeItem(POPUP_TAB_KEY_PREFIX + provider)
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
  // A pop-out bound to this exact authorization wins: window.open copies the
  // opener's sessionStorage, so an abandoned same-tab entry can sit in the
  // pop-out too, and must not shadow the state this callback belongs to.
  const popup = takePopupConnectorOAuth(provider, oauthState)
  if (popup) {
    try {
      sessionStorage.removeItem(KEY_PREFIX + provider)
    } catch {
      // ignore
    }
    return popup
  }
  try {
    const raw = sessionStorage.getItem(KEY_PREFIX + provider)
    sessionStorage.removeItem(KEY_PREFIX + provider)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as PendingConnectorOAuth).state === "string"
      ) {
        return { state: (parsed as PendingConnectorOAuth).state }
      }
    }
  } catch {
    // No pending state.
  }
  return null
}

/**
 * The pop-out's own pending state for this authorization, consumed, and the
 * tab marked as a setup pop-out so a reload of its callback still reports
 * back and closes instead of opening the app. Leaves any same-tab state.
 *
 * Only the exact OAuth state binds a callback to a pop-out. A callback with
 * no state (a provider that drops it from an error, against RFC 6749
 * §4.1.2.1) cannot be told from another tab's, so it claims nothing.
 */
export function takePopupConnectorOAuth(
  provider: string,
  oauthState: string
): PendingConnectorOAuth | null {
  const popup = readPopupConnectorOAuth(provider, oauthState, true)
  if (popup) {
    try {
      sessionStorage.setItem(POPUP_TAB_KEY_PREFIX + provider, "1")
    } catch {
      // Storage unavailable: only a reload loses the pop-out's identity.
    }
  }
  return popup
}

/** This tab is a setup pop-out for the provider (see takePopupConnectorOAuth). */
export function isConnectorOAuthPopupTab(provider: string): boolean {
  try {
    return sessionStorage.getItem(POPUP_TAB_KEY_PREFIX + provider) === "1"
  } catch {
    return false
  }
}

// --- Pop-out (web) ---------------------------------------------------------
//
// During conversational onboarding nothing leaves the chat (DITTO-2778), so a
// chat app's authorize page opens in a pop-out instead of this tab. The
// pop-out is opened inside the person's click, before the backend has minted
// the challenge, so it never sees this tab's sessionStorage: the pending state
// lives in localStorage instead, bound to the provider's OAuth `state` and as
// short-lived as the native one. Once the provider has been visited,
// Cross-Origin-Opener-Policy severs the pop-out from the chat for good, so the
// callback says it finished through storage and a BroadcastChannel, then
// closes itself (connectionWindow.ts).

const POPUP_KEY_PREFIX = "connector-oauth-popup:"
// In the pop-out's own sessionStorage: this tab is a setup pop-out.
const POPUP_TAB_KEY_PREFIX = "connector-oauth-popup-tab:"
export const CONNECTOR_OAUTH_POPUP_DONE_KEY = "connector-oauth-popup-done"

export type ConnectorOAuthPopupOutcome = "connected" | "failed"

/**
 * Opens the pop-out inside the click's own call stack, so popup blockers see
 * it as the person's. The URL is assigned once the backend has minted it.
 * Null in the native app (it opens the system browser instead) and when the
 * browser blocked it.
 */
export function openConnectorOAuthPopup(provider: string): Window | null {
  if (Capacitor.isNativePlatform() || usesDesktopOAuthBridge()) return null
  const popup = window.open(
    "",
    `ditto-connector-oauth-${window.location.host}-${provider}`,
    "popup,width=560,height=760"
  )
  if (!popup) return null
  try {
    popup.opener = null
  } catch {
    // Some embedded browsers expose opener as read-only.
  }
  return popup
}

/** Keeps the pending state where the pop-out's callback can read it. */
export function savePopupConnectorOAuth(
  provider: string,
  authorizationURL: string,
  pending: PendingConnectorOAuth
): boolean {
  let oauthState: string | null
  try {
    oauthState = new URL(authorizationURL).searchParams.get("state")
  } catch {
    return false
  }
  if (!oauthState) return false
  try {
    localStorage.setItem(
      POPUP_KEY_PREFIX + provider,
      JSON.stringify({
        state: pending.state,
        oauthState,
        expiresAt: Date.now() + NATIVE_PENDING_TTL,
      })
    )
    return true
  } catch {
    return false
  }
}

function readPopupConnectorOAuth(
  provider: string,
  oauthState: string,
  consume: boolean
): PendingConnectorOAuth | null {
  if (!oauthState) return null
  try {
    const key = POPUP_KEY_PREFIX + provider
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
    return { state: pending.state, popup: true }
  } catch {
    return null
  }
}

/** The pop-out's callback: tell the chat how it ended. */
export function signalConnectorOAuthPopupDone(
  provider: string,
  outcome: ConnectorOAuthPopupOutcome
): void {
  // The value must change every time: a storage event is skipped when a key
  // is rewritten with the value it already had.
  const value = {
    provider,
    outcome,
    nonce: `${Date.now()}:${Math.random().toString(36).slice(2)}`,
  }
  try {
    localStorage.setItem(CONNECTOR_OAUTH_POPUP_DONE_KEY, JSON.stringify(value))
  } catch {
    // The BroadcastChannel below still reaches the chat.
  }
  try {
    const channel = new BroadcastChannel(CONNECTOR_OAUTH_POPUP_DONE_KEY)
    channel.postMessage(value)
    channel.close()
  } catch {
    // Storage remains the fallback on older browsers.
  }
}

/** The chat: hear a pop-out finish. Returns the unsubscribe. */
export function onConnectorOAuthPopupDone(
  listener: (provider: string, outcome: ConnectorOAuthPopupOutcome) => void
): () => void {
  const seen = new Set<string>()
  const handle = (raw: unknown) => {
    const value = typeof raw === "string" ? safeParse(raw) : raw
    if (
      !value ||
      typeof value !== "object" ||
      typeof (value as { provider?: unknown }).provider !== "string" ||
      typeof (value as { nonce?: unknown }).nonce !== "string"
    )
      return
    const { provider, outcome, nonce } = value as {
      provider: string
      outcome: unknown
      nonce: string
    }
    // Storage and the channel both deliver it; answer once.
    if (seen.has(nonce)) return
    seen.add(nonce)
    listener(provider, outcome === "connected" ? "connected" : "failed")
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === CONNECTOR_OAUTH_POPUP_DONE_KEY && event.newValue)
      handle(event.newValue)
  }
  window.addEventListener("storage", onStorage)
  let channel: BroadcastChannel | null = null
  try {
    channel = new BroadcastChannel(CONNECTOR_OAUTH_POPUP_DONE_KEY)
    channel.onmessage = (event) => handle(event.data)
  } catch {
    channel = null
  }
  return () => {
    window.removeEventListener("storage", onStorage)
    channel?.close()
  }
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw)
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
