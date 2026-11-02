import type { User } from "firebase/auth"

export const PASSWORD_PROVIDER_ID = "password"

export function hasNonPasswordProvider(user: Pick<User, "providerData">) {
  return user.providerData.some(
    (provider) => provider.providerId !== PASSWORD_PROVIDER_ID
  )
}

export function requiresEmailVerificationForAccess(
  user: Pick<User, "emailVerified" | "providerData">
) {
  if (user.emailVerified) return false
  return !hasNonPasswordProvider(user)
}

export function canAccessAuthenticatedRoutes(
  user: Pick<User, "emailVerified" | "providerData"> | null
) {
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
