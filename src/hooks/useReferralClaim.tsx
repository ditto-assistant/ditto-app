import { createEffect, type VoidComponent } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import {
  captureReferralParam,
  claimStoredReferralCode,
  getStoredReferralCode,
  storedCodeVersion,
} from "@/lib/referralCode"

/**
 * Claims a stored referral code once the signed-in account exists on the
 * backend. Runs outside every route, so the claim happens whichever path a new
 * user takes after signing up (onboarding, a deep link, the plain app).
 *
 * Waits for the profile query to succeed rather than just for Firebase: a
 * brand-new account is created on the backend by Login after sign-in, and a
 * claim that raced ahead of it would be answered for an account that does not
 * exist yet.
 */
function useReferralClaim(): void {
  const { user } = useAuth()
  const userQuery = useUser()
  // One attempt per account and code per page load. A kept code (network or
  // server error) is retried on the next load.
  const attempted = new Set<string>()

  // `?ref=<code>` on any app URL. Read once at boot, before the router can
  // rewrite the location.
  if (typeof window !== "undefined")
    captureReferralParam(window.location.search)

  createEffect(
    () => ({
      current: user(),
      ready: userQuery.isSuccess && !userQuery.isPlaceholderData,
      version: storedCodeVersion(),
    }),
    ({ current, ready }) => {
      const uid = current?.uid
      // Plain store props only: this component sits above the app-wide
      // Suspense boundary and must never read the profile's `.data`.
      if (!uid || !ready) return
      const code = getStoredReferralCode()
      if (!code) return
      const attempt = `${uid}:${code}`
      if (attempted.has(attempt)) return
      attempted.add(attempt)
      if (current) void claimStoredReferralCode(current)
    }
  )
}

export const ReferralClaimSync: VoidComponent = () => {
  useReferralClaim()
  return null
}
