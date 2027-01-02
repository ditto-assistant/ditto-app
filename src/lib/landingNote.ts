import { onAccountStorageForgotten } from "@/lib/accountStorage"
import { acquisitionForSetup } from "./acquisitionPrivacy"
import { stageCrew } from "./crewPlan"
import type { Acquisition } from "@/api/onboarding"
import { parseOnboardingAcquisition } from "@/lib/onboardingIntent"

/**
 * This browser's note of the landing context a new account arrived with, kept
 * while `/onboarding` hands it to Ditto's chat (DITTO-3132). The server learns
 * the context only once the account has consented, which now happens in the
 * chat. Keyed by uid, so another account on this browser never inherits it.
 * Expires after a week.
 */
const PREFIX = "ditto.landingNote.v1."
const TTL_MS = 7 * 24 * 60 * 60 * 1000
// Private browsing and embedded browsers can reject storage. Keep only the
// current tab's bounded note when persistence fails, with the same expiry.
const pending = new Map<string, string>()
const REFERRER = /^[a-z0-9.-]{1,120}$/

/** Only allowlisted landing keys, plus the referring host. */
function bounded(value: unknown): Acquisition & { referrer?: string } {
  if (value === null || typeof value !== "object") return {}
  const params = new URLSearchParams()
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") params.set(key, item)
  }
  const referrer = params.get("referrer") ?? ""
  return acquisitionForSetup({
    ...parseOnboardingAcquisition(params),
    ...(REFERRER.test(referrer) ? { referrer } : {}),
  })
}

export function rememberLanding(uid: string, landing: Record<string, string>) {
  const kept = bounded(landing)
  if (!uid || Object.keys(kept).length === 0) return
  // The first plan and the first campaign can come from separate visits.
  stageCrew(uid, kept.intent)
  // A retry or a second visit before consent must not replace the first ad.
  if (readLanding(uid)?.utm_campaign) return
  const note = JSON.stringify({ at: Date.now(), landing: kept })
  try {
    localStorage.setItem(PREFIX + uid, note)
    pending.delete(uid)
  } catch {
    pending.set(uid, note)
  }
}

/** The noted landing context, or null when there is none to send. */
export function readLanding(uid: string): Record<string, string> | null {
  if (!uid) return null
  try {
    const raw = pending.get(uid) ?? localStorage.getItem(PREFIX + uid)
    if (!raw) return null
    const saved = JSON.parse(raw) as { at?: unknown; landing?: unknown } | null
    const landing = bounded(saved?.landing)
    if (
      typeof saved?.at !== "number" ||
      saved.at - Date.now() > 60_000 ||
      Date.now() - saved.at > TTL_MS ||
      Object.keys(landing).length === 0
    ) {
      forgetLanding(uid)
      return null
    }
    return landing as Record<string, string>
  } catch {
    return null
  }
}

export function forgetLanding(uid: string) {
  pending.delete(uid)
  try {
    localStorage.removeItem(PREFIX + uid)
  } catch {
    // Nothing to forget.
  }
}

onAccountStorageForgotten((uid, unsavedWork) => {
  if (unsavedWork !== "keep") pending.delete(uid)
})
