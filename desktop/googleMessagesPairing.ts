// v0.3.1 consumes a failed pairing flow even when it replies with 502.
// Only translate known terminal results. Never forward provider text as instructions.
export const pairingHints = new Map([
  [
    "could not start pairing; check Google Messages on the Android phone and try again",
    "Pairing didn’t start. Check that your phone is online and ready for Device pairing, then sign in again.",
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
