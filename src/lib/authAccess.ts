import type { User } from "firebase/auth"

export const PASSWORD_PROVIDER_ID = "password"

export function hasNonPasswordProvider(user: Pick<User, "providerData">) {
  return user.providerData.some(
    (provider) => provider.providerId !== PASSWORD_PROVIDER_ID
  )
}

type AccessUser = Pick<User, "emailVerified" | "providerData"> & {
  /** Optional so partial fixtures stay valid; Firebase always sets it. */
  isAnonymous?: boolean
}

/**
 * A wallet-only account (Sign in with Bittensor, DITTO-2803). The backend
 * creates its Firebase user with no email and no provider, and it signs in
 * with a custom token minted only after a verified coldkey signature. There
 * is no address to verify, so the email gate does not apply. Mirrors the
 * backend's own test for a custom-token-only account (no provider info).
 * Adding an email later goes through verifyBeforeUpdateEmail, which sets the
 * address only once it is verified, so linking never re-locks the account.
 */
export function isWalletOnlyAccount(user: AccessUser) {
  return !user.isAnonymous && user.providerData.length === 0
}

export function requiresEmailVerificationForAccess(user: AccessUser) {
  if (user.emailVerified) return false
  if (isWalletOnlyAccount(user)) return false
  return !hasNonPasswordProvider(user)
}

export function canAccessAuthenticatedRoutes(user: AccessUser | null) {
  if (!user) return false
  return !requiresEmailVerificationForAccess(user)
}

// Suffix (with leading "@") required for the Firebase email to be treated as an
// OmniAura admin. Mirrors the backend's adminauth.AdminEmailDomain — kept as a
// constant rather than env-configurable so admin authority cannot be widened
// client-side.
export const ADMIN_EMAIL_DOMAIN = "@omniaura.ai"

// isOmniauraAdmin reports whether the signed-in user is a verified OmniAura
// administrator. Mirrors backend adminauth.IsOmniauraAdmin: the email must be
// verified AND end in @omniaura.ai. This is a client-side gate for UX only
// (e.g. the /cli-auth bridge refuses to hand a token to a non-admin); the
// backend's RequireOmniauraAdmin remains the real authority.
export function isOmniauraAdmin(
  user: Pick<User, "email" | "emailVerified"> | null
) {
  if (!user || !user.emailVerified) return false
  const email = (user.email ?? "").trim().toLowerCase()
  return email.endsWith(ADMIN_EMAIL_DOMAIN)
}
