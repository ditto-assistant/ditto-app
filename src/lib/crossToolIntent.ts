import { type CrossToolIntent, isCrossToolIntent } from "@/api/crossTool"
import type { Acquisition } from "@/api/onboarding"
import { acquisitionForSetup } from "@/lib/acquisitionPrivacy"
import { parseOnboardingAcquisition } from "@/lib/onboardingIntent"

/**
 * This browser's note of a paid-ad intent for one signed-in account, kept
 * until the server has its own record (the landing context is written when the
 * Terms are accepted). Keyed by uid, so a different account on the same
 * browser never inherits it; sign-out clears localStorage anyway. Expires
 * after a week.
 *
 * The note also keeps the ad's landing context, because the server only
 * learns the intent from a landing context the app sends: an account that left
 * before the Terms and came back without the ad's link must still send it, or
 * the server refuses the setup's tool plan.
 */
const PREFIX = "ditto.crossToolIntent.v1."
const TTL_MS = 7 * 24 * 60 * 60 * 1000

type Note = { intent: CrossToolIntent; at: number; landing: Acquisition }

function readNote(uid: string): Note | null {
  if (!uid) return null
  try {
    const raw = localStorage.getItem(PREFIX + uid)
    if (!raw) return null
    const saved = JSON.parse(raw) as {
      intent?: unknown
      at?: unknown
      landing?: unknown
    } | null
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
    return {
      intent: saved.intent,
      at: saved.at,
      landing: boundedLanding(saved.landing, saved.intent),
    }
  } catch {
    return null
  }
}

/** Only allowlisted landing keys, and always the note's own intent. */
function boundedLanding(value: unknown, intent: CrossToolIntent): Acquisition {
  const params = new URLSearchParams()
  if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string") params.set(key, item)
    }
  }
  params.set("intent", intent)
  return acquisitionForSetup(parseOnboardingAcquisition(params))
}

/**
 * Note the intent for this account. `landing` is the ad's landing context when
 * this visit carried it; a note for the same intent keeps the values it does
 * not replace.
 */
export function rememberCrossToolIntent(
  uid: string,
  intent: CrossToolIntent,
  landing?: Acquisition
) {
  if (!uid) return
  const previous = readNote(uid)
  // Same intent: this visit's values win, and campaign values it lacks (a
  // link carrying only the intent) are kept from the ad.
  const kept =
    previous?.intent === intent ? { ...previous.landing, ...landing } : landing
  try {
    localStorage.setItem(
      PREFIX + uid,
      JSON.stringify({
        intent,
        at: Date.now(),
        landing: boundedLanding(kept, intent),
      })
    )
  } catch {
    // Storage may be blocked; the server record still resumes the setup.
  }
}

export function readCrossToolIntent(uid: string): CrossToolIntent | null {
  return readNote(uid)?.intent ?? null
}

/**
 * The landing context to send for a noted intent the server has not recorded
 * yet: the ad's campaign values, always including the intent.
 */
export function readCrossToolLanding(uid: string): Acquisition | null {
  return readNote(uid)?.landing ?? null
}

export function forgetCrossToolIntent(uid: string) {
  try {
    localStorage.removeItem(PREFIX + uid)
  } catch {
    // Nothing to forget.
  }
}
