import type { User } from "firebase/auth"

const PASSWORD_PROVIDER_ID = "password"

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
