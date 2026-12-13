// v0.3.1 consumes a failed pairing flow even when it replies with 502.
// Only translate known terminal results. Never forward provider text as instructions.
export const pairingHints = new Map([
  [
    "Google Messages requires additional verification",
    "Google requires an extra security check before it can show your phone. Ditto can’t complete that check yet.",
  ],
  [
    "Google Messages denied device lookup",
    "Google denied Ditto access to the device list for this account (403). No pairing request reached your phone.",
  ],
  [
    "could not start pairing; check Google Messages on the Android phone and try again",
    "Ditto couldn’t start pairing with Google Messages. Check your internet connection and sign in again with the Google Account on your phone.",
  ],
  [
    "no Android phone running Google Messages was found on this Google account",
    "No phone found. Sign in with the same Google Account you use in Google Messages on your Android phone.",
  ],
  [
    "the Android phone has not been online recently; open Google Messages on your phone and try again",
    "Bring your Android phone online, open Google Messages and try again.",
  ],
  [
    "the emoji selected on the Android phone did not match; start again",
    "The emoji didn’t match. Sign in again and tap the matching emoji on your phone.",
  ],
  [
    "pairing was cancelled on the Android phone; start again",
    "Pairing was cancelled on your phone. Sign in again to reconnect.",
  ],
  [
    "pairing timed out waiting for confirmation on the Android phone; start again",
    "Pairing timed out. Sign in again and tap the matching emoji on your phone.",
  ],
  ["pairing expired; start again", "Pairing expired. Sign in again."],
  [
    "pairing was rejected or expired; start again",
    "Pairing was rejected or expired. Sign in again.",
  ],
])

export function isGooglePairingHint(message: string): boolean {
  return Array.from(pairingHints.values()).includes(message)
}

// libgm wraps both RequestError and HTTPError here. Never log the raw
// response, URLs, request headers, or provider-controlled error text.
export function deviceLookupFailure(cause: string): string {
  const detail = cause.slice("failed to prepare gaia pairing: ".length)
  const code = /^(?:HTTP |unexpected http )(\d{3})\b/.exec(detail)?.[1]
  if (code === "401") return "unauthenticated 401"
  if (code === "403") return "forbidden 403"
  if (code === "429") return "rate limited"
  if (code?.startsWith("5")) return "service error"
  if (code) return "HTTP error"
  if (detail.includes("context deadline exceeded")) return "timeout"
  if (detail.startsWith("Post ")) return "network error"
  return "unknown error"
}
