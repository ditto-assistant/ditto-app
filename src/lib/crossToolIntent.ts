import { type CrossToolIntent, isCrossToolIntent } from "@/api/crossTool"

/**
 * This browser's note of a paid-ad intent for one signed-in account, kept
 * until the server has its own record (the landing context is written when the
 * Terms are accepted). Keyed by uid, so a different account on the same
 * browser never inherits it; sign-out clears localStorage anyway. Expires
 * after a week.
 */
const PREFIX = "ditto.crossToolIntent.v1."
const TTL_MS = 7 * 24 * 60 * 60 * 1000

export function rememberCrossToolIntent(uid: string, intent: CrossToolIntent) {
  if (!uid) return
  try {
    localStorage.setItem(
      PREFIX + uid,
      JSON.stringify({ intent, at: Date.now() })
    )
  } catch {
    // Storage may be blocked; the server record still resumes the setup.
  }
}

export function readCrossToolIntent(uid: string): CrossToolIntent | null {
  if (!uid) return null
  try {
    const raw = localStorage.getItem(PREFIX + uid)
    if (!raw) return null
    const saved = JSON.parse(raw) as { intent?: unknown; at?: unknown } | null
    if (
      saved === null ||
      typeof saved !== "object" ||
      !isCrossToolIntent(saved.intent) ||
      typeof saved.at !== "number" ||
      Date.now() - saved.at > TTL_MS
    ) {
      localStorage.removeItem(PREFIX + uid)
      return null
    }
    return saved.intent
  } catch {
    return null
  }
}

export function forgetCrossToolIntent(uid: string) {
  try {
    localStorage.removeItem(PREFIX + uid)
  } catch {
    // Nothing to forget.
  }
}
