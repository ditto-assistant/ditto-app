import {
  hasAnyLocallyAcceptedTOS,
  hasLocallyAcceptedTOS,
} from "@/api/termsOfServicePolicy"
import { getAPIBaseURL } from "@/firebaseConfig"
import { readMainFeedSnapshot } from "@/lib/mainFeedSnapshot"
import { readLocalOnboarding } from "@/lib/onboardingLocalState"

/**
 * Synchronous per-(API-base, uid) mirror of whether this account has confirmed
 * acceptance of the current Terms of Service.
 *
 * IndexedDB query cache hydration is asynchronous, so on frame 0 of a warm
 * reload TanStack Query does not hold `["tosStatus", uid]` yet. Without this
 * hint, holding the shell until Terms status is known would briefly flash a
 * loader for returning consented users on every reload.
 *
 * - `"consented"`: written once `hasAcceptedCurrentTOS` is confirmed for this
 *   account on this backend.
 * - `"owed"`: written when the server reports the current Terms are not
 *   accepted, overriding any older pre-deploy localStorage hints on reload.
 * - `null`: never recorded (or cleared on sign-out / account removal).
 *
 * Never used to authorize prompt sends (`TermsSendHoldSync` keeps its own
 * fail-closed hold).
 */

export type TermsConsentHint = "consented" | "owed"

interface StoredTermsConsentSnapshot {
  version: 1
  state: TermsConsentHint
  tosVersion?: string
  savedAt: number
}

const SNAPSHOT_KEY_PREFIX = "ditto:tos-consent:v1:"

function storageKeyFor(uid: string): string {
  const apiScope = encodeURIComponent(getAPIBaseURL())
  return `${SNAPSHOT_KEY_PREFIX}${apiScope}:${encodeURIComponent(uid)}`
}

function uidFromSnapshotKey(key: string): string | null {
  if (!key.startsWith(SNAPSHOT_KEY_PREFIX)) return null
  const rest = key.slice(SNAPSHOT_KEY_PREFIX.length)
  const sep = rest.indexOf(":")
  if (sep === -1) return null
  try {
    return decodeURIComponent(rest.slice(sep + 1))
  } catch {
    return null
  }
}

export function writeTermsConsentSnapshot(
  uid: string,
  state: TermsConsentHint,
  tosVersion?: string,
  savedAt = Date.now()
): void {
  if (!uid || typeof localStorage === "undefined") return
  const trimmedVersion = tosVersion?.trim()
  if (state === "consented" && !trimmedVersion) return
  const payload: StoredTermsConsentSnapshot = {
    version: 1,
    state,
    ...(trimmedVersion ? { tosVersion: trimmedVersion } : {}),
    savedAt,
  }
  try {
    localStorage.setItem(storageKeyFor(uid), JSON.stringify(payload))
  } catch {
    // Storage may be unavailable or full.
  }
}

export function readTermsConsentSnapshot(
  uid: string,
  expectedTosVersion?: string | null
): TermsConsentHint | null {
  if (!uid || typeof localStorage === "undefined") return null
  const key = storageKeyFor(uid)
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredTermsConsentSnapshot>
    if (
      !parsed ||
      parsed.version !== 1 ||
      (parsed.state !== "consented" && parsed.state !== "owed") ||
      (parsed.state === "consented" &&
        (typeof parsed.tosVersion !== "string" ||
          parsed.tosVersion.trim().length === 0))
    ) {
      localStorage.removeItem(key)
      return null
    }
    if (parsed.state === "consented") {
      const expected = expectedTosVersion?.trim()
      if (expected && parsed.tosVersion !== expected) {
        return "owed"
      }
    }
    return parsed.state
  } catch {
    try {
      localStorage.removeItem(key)
    } catch {
      // Ignore cleanup errors in restricted storage contexts.
    }
    return null
  }
}

/**
 * Synchronous frame-0 hint that `uid` is a returning consented account on this
 * browser, so warm reloads open straight into the shell before IndexedDB or
 * network revalidation completes.
 *
 * Returns `false` whenever the server last reported Terms as owed, when a
 * stored consent snapshot does not match a known `expectedTosVersion`, or for
 * any brand-new account with no prior history or acceptance on this browser.
 */
export function hasConsentedAccountHint(
  uid: string,
  expectedTosVersion?: string | null
): boolean {
  if (!uid) return false
  const snapshot = readTermsConsentSnapshot(uid, expectedTosVersion)
  if (snapshot === "consented") return true
  if (snapshot === "owed") return false
  const expected = expectedTosVersion?.trim()
  if (expected) {
    if (hasLocallyAcceptedTOS(uid, expected)) return true
  } else if (hasAnyLocallyAcceptedTOS(uid)) {
    return true
  }
  const localOnboarding = readLocalOnboarding(uid)
  if (localOnboarding.completed || localOnboarding.dismissed) return true
  return readMainFeedSnapshot(uid) !== null
}

/**
 * Remove stored consent snapshots for `uid` across every API-base scope
 * without touching other signed-in accounts.
 */
export function clearTermsConsentSnapshot(uid: string): void {
  if (!uid || typeof localStorage === "undefined") return
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key && uidFromSnapshotKey(key) === uid) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}

export function clearAllTermsConsentSnapshots(): void {
  if (typeof localStorage === "undefined") return
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(SNAPSHOT_KEY_PREFIX)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}
