import type { User } from "firebase/auth"
import { createSignal } from "solid-js"
import { claimReferralCode } from "@/api/referrals"
import { onboardingSignupPath } from "@/lib/onboardingIntent"
import { getErrorStatus } from "@/types/errors"

// A referral link (heyditto.ai/r/<code> or ?ref=<code> on any app URL) is
// remembered in this browser for 30 days, then claimed once by whichever
// account signs in next. The claim, not this store, decides whether the code
// binds: the backend only binds a new account, first claim wins.

const KEY = "ditto.referralCode"
export const REFERRAL_CODE_TTL_MS = 30 * 24 * 60 * 60 * 1000

// Lowercase base32 in two groups of four. The hyphen keeps codes disjoint from
// usernames.
const CODE_PATTERN = /^[a-z2-7]{4}-[a-z2-7]{4}$/

type Stored = { code: string; expiresAt: number }

// Bumped on every write so a signed-in claim effect notices a code stored after
// it last ran (a signed-in visitor opening /r/<code>).
const [storedCodeVersion, setStoredCodeVersion] = createSignal(0)
export { storedCodeVersion }

/** Trimmed, lowercased code, or null when it is not a referral code. */
export function normalizeReferralCode(
  raw: string | null | undefined
): string | null {
  const code = (raw ?? "").trim().toLowerCase()
  return CODE_PATTERN.test(code) ? code : null
}

/** Remembers a valid code for 30 days. Returns whether it was stored. */
export function storeReferralCode(
  raw: string | null | undefined,
  now: number = Date.now()
): boolean {
  const code = normalizeReferralCode(raw)
  if (!code) return false
  try {
    const value: Stored = { code, expiresAt: now + REFERRAL_CODE_TTL_MS }
    localStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    // Storage may be unavailable (private mode, blocked site data).
    return false
  }
  setStoredCodeVersion((n) => n + 1)
  return true
}

/** The stored code, or null when absent, expired or malformed. */
export function getStoredReferralCode(now: number = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<Stored> | null
    const code = normalizeReferralCode(
      typeof value?.code === "string" ? value.code : ""
    )
    if (
      !code ||
      typeof value?.expiresAt !== "number" ||
      now > value.expiresAt
    ) {
      localStorage.removeItem(KEY)
      return null
    }
    return code
  } catch {
    return null
  }
}

export function clearStoredReferralCode(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}

/** Stores `?ref=<code>` from a URL query string, if present and valid. */
export function captureReferralParam(search: string): boolean {
  try {
    return storeReferralCode(new URLSearchParams(search).get("ref"))
  } catch {
    return false
  }
}

/** Where a signed-out visitor goes from /r/<code>. */
export function referralSignupPath(): string {
  return onboardingSignupPath(new URLSearchParams({ landing: "referral" }))
}

export type ReferralClaimOutcome = "none" | "cleared" | "kept"

/**
 * Whether a claim response is terminal for the stored code. Any 200 is (the
 * `result` says why it did or did not bind, and asking again gives the same
 * answer), and so are 400/404. A network failure, 401 or 5xx is not: the code
 * stays for a later attempt.
 */
export function isTerminalClaimResponse(
  result: { ok?: unknown; err?: Error } | undefined
): boolean {
  if (!result) return false
  if (!result.err) return true
  const status = getErrorStatus(result.err)
  return status === 400 || status === 404
}

/**
 * Claims the stored code for `user` once and applies the clearing rules.
 * Never throws; the caller fires and forgets.
 */
export async function claimStoredReferralCode(
  user?: User
): Promise<ReferralClaimOutcome> {
  const code = getStoredReferralCode()
  if (!code) return "none"
  let result: Awaited<ReturnType<typeof claimReferralCode>> | undefined
  try {
    result = await claimReferralCode(code, user)
  } catch {
    result = undefined
  }
  if (!isTerminalClaimResponse(result)) return "kept"
  // Only clear the code this request answered: a newer link opened while the
  // request was in flight gets its own claim.
  if (getStoredReferralCode() === code) clearStoredReferralCode()
  return "cleared"
}
