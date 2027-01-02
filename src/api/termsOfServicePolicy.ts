import { accountKeyPart } from "@/lib/accountStorage"
/**
 * Terms of Service acceptance rules, with no fetch client, Firebase or query
 * cache, so the separate auth site (apps/auth) records acceptance exactly as
 * the app does (DITTO-2792). The app's hook, src/hooks/useTermsOfService.ts,
 * re-exports these.
 */

/** `GET /api/v2/terms-of-service`: the current Terms. */
export interface TermsOfServiceDocument {
  id: number
  content: string
  version: string
  published_at: string
}

/** `GET /api/v2/users/{uid}/tos-status`. */
export interface TermsAcceptanceStatus {
  has_accepted: boolean
  /** False only for an account that has never accepted any version. */
  ever_accepted?: boolean
  tos_version?: string
  accepted_at?: string
}

export interface SignupEmailChoices {
  noticeVersion: string
  onboarding: boolean
  newsletter: boolean
  productUpdates: boolean
}

const TOS_ACCEPTANCE_STORAGE_PREFIX = "ditto:tos-accepted"

function getTOSAcceptanceStorageKey(userId: string, tosVersion: string) {
  return `${TOS_ACCEPTANCE_STORAGE_PREFIX}:${accountKeyPart(userId)}:${tosVersion}`
}

export function rememberAcceptedTOS(userId: string, tosVersion: string) {
  try {
    localStorage.setItem(getTOSAcceptanceStorageKey(userId, tosVersion), "true")
  } catch {
    // localStorage can be unavailable in restricted browser contexts.
  }
}

export function hasLocallyAcceptedTOS(userId: string, tosVersion: string) {
  try {
    return (
      localStorage.getItem(getTOSAcceptanceStorageKey(userId, tosVersion)) ===
      "true"
    )
  } catch {
    return false
  }
}

/**
 * True if this browser previously recorded any Terms acceptance for `userId`.
 * Used only as a pre-deploy warm-boot hint when the current Terms document has
 * not loaded yet; never authoritative once the current version is known.
 */
export function hasAnyLocallyAcceptedTOS(userId: string): boolean {
  if (!userId) return false
  const prefix = `${TOS_ACCEPTANCE_STORAGE_PREFIX}:${accountKeyPart(userId)}:`
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(prefix) && localStorage.getItem(key) === "true") {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}

export function hasAcceptedCurrentTOS(
  status: TermsAcceptanceStatus | null,
  tos: Pick<TermsOfServiceDocument, "version"> | null,
  userId: string | undefined
) {
  if (!status?.has_accepted || !tos) return false
  if (status.tos_version === tos.version) return true

  // Some status responses only report that the user has accepted, not the
  // accepted version. Native restarts are more likely to lose the optimistic
  // query cache, so fall back to the version recorded after a successful
  // server-side accept on this device.
  return (
    !status.tos_version &&
    !!userId &&
    hasLocallyAcceptedTOS(userId, tos.version)
  )
}

/**
 * The body of `POST /api/v2/terms-of-service/accept`. Signup email choices
 * belong only to a first acceptance: the backend refuses them from an account
 * that accepted an earlier version.
 */
export function termsAcceptanceRequest(
  userId: string,
  tosId: number,
  ageAcknowledged: boolean,
  emailChoices?: SignupEmailChoices
): {
  userID: string
  tosID: number
  ageAcknowledged: boolean
  emailChoices?: SignupEmailChoices
} {
  return {
    userID: userId,
    tosID: tosId,
    ageAcknowledged,
    ...(emailChoices ? { emailChoices } : {}),
  }
}
