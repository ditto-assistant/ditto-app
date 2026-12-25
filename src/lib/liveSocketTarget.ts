// The backend's Live Mode subprotocol. It must be offered beside the token:
// the server selects this one, so the token is never echoed in the handshake.
const LIVE_SUBPROTOCOL = "ditto-realtime.v1"
const TOKEN_SUBPROTOCOL_PREFIX = "firebase-token."

/**
 * Moves the sign-in token of a Live Mode URL into the WebSocket subprotocols,
 * because request logs record URLs. The Desktop preload imports this too, so
 * keep it free of app imports.
 */
export function liveSocketTarget(url: string): {
  url: string
  protocols: string[]
} {
  const target = new URL(url)
  const token = target.searchParams.get("token")
  target.searchParams.delete("token")
  return {
    url: target.href,
    protocols: token
      ? [LIVE_SUBPROTOCOL, `${TOKEN_SUBPROTOCOL_PREFIX}${token}`]
      : [],
  }
}
