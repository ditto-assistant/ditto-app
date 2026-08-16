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
