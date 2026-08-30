// Session-scoped carry for a chat-connector OAuth round trip.
//
// The connector's Connect flow is challenge-based: the backend returns an
// encrypted state blob that must accompany the NEXT Connect call. An OAuth
// dance leaves the app for the provider's authorize page, so the blob rides in
// sessionStorage across the redirect — sessionStorage (not localStorage)
// because the state is single-use, tab-scoped, and worthless after the
// exchange.

const KEY_PREFIX = "connector-oauth:"

export interface PendingConnectorOAuth {
  /** The backend's AES-encrypted challenge state (opaque). */
  state: string
}

export function connectorOAuthCallbackPath(provider: string): string {
  return `/connect/oauth/${encodeURIComponent(provider)}`
}

export function connectorOAuthRedirectUri(provider: string): string {
  return window.location.origin + connectorOAuthCallbackPath(provider)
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
  provider: string
): PendingConnectorOAuth | null {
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
