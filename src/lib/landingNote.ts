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
const REFERRER = /^[a-z0-9.-]{1,120}$/

/** Only allowlisted landing keys, plus the referring host. */
function bounded(value: unknown): Acquisition & { referrer?: string } {
  if (value === null || typeof value !== "object") return {}
  const params = new URLSearchParams()
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") params.set(key, item)
  }
  const referrer = params.get("referrer") ?? ""
  return {
    ...parseOnboardingAcquisition(params),
    ...(REFERRER.test(referrer) ? { referrer } : {}),
  }
}

export function rememberLanding(uid: string, landing: Record<string, string>) {
  const kept = bounded(landing)
  if (!uid || Object.keys(kept).length === 0) return
  try {
    localStorage.setItem(
      PREFIX + uid,
      JSON.stringify({ at: Date.now(), landing: kept })
    )
  } catch {
    // Storage may be blocked; setup goes ahead without the attribution.
  }
}

/** The noted landing context, or null when there is none to send. */
export function readLanding(uid: string): Record<string, string> | null {
  if (!uid) return null
  try {
    const raw = localStorage.getItem(PREFIX + uid)
    if (!raw) return null
    const saved = JSON.parse(raw) as { at?: unknown; landing?: unknown } | null
    const landing = bounded(saved?.landing)
    if (
      typeof saved?.at !== "number" ||
      Date.now() - saved.at > TTL_MS ||
      Object.keys(landing).length === 0
    ) {
      localStorage.removeItem(PREFIX + uid)
      return null
    }
    return landing as Record<string, string>
  } catch {
    return null
  }
}

export function forgetLanding(uid: string) {
  try {
    localStorage.removeItem(PREFIX + uid)
  } catch {
    // Nothing to forget.
  }
}
