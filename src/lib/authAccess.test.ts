import { describe, expect, it } from "vitest"
import {
  canAccessAuthenticatedRoutes,
  hasNonPasswordProvider,
  isWalletOnlyAccount,
  requiresEmailVerificationForAccess,
} from "./authAccess"

const user = (
  emailVerified: boolean,
  providerIds: string[]
): Parameters<typeof canAccessAuthenticatedRoutes>[0] => ({
  emailVerified,
  providerData: providerIds.map((providerId) => ({
    displayName: null,
    email: null,
    phoneNumber: null,
    photoURL: null,
    providerId,
    uid: `${providerId}:uid`,
  })),
})

describe("authAccess", () => {
  it("requires email verification for password-only users", () => {
    expect(requiresEmailVerificationForAccess(user(false, ["password"])!)).toBe(
      true
    )
    expect(canAccessAuthenticatedRoutes(user(false, ["password"]))).toBe(false)
  })

  it("allows verified password users", () => {
    expect(canAccessAuthenticatedRoutes(user(true, ["password"]))).toBe(true)
  })

  it("allows OAuth users even when Firebase emailVerified is false", () => {
    expect(hasNonPasswordProvider(user(false, ["github.com"])!)).toBe(true)
    expect(canAccessAuthenticatedRoutes(user(false, ["github.com"]))).toBe(true)
    expect(canAccessAuthenticatedRoutes(user(false, ["twitter.com"]))).toBe(
      true
    )
  })

  it("allows linked accounts with any non-password provider", () => {
    expect(
      canAccessAuthenticatedRoutes(user(false, ["password", "github.com"]))
    ).toBe(true)
  })

  it("keeps an OAuth user authorized after they set a password", () => {
    // Settings lets a federated user link a password credential. Linking never
    // drops the federated provider, so this must not start subjecting them to
    // the email-verification gate — that would bounce them to /login the next
    // time they navigate. providerData order mirrors a real linked account.
    expect(
      canAccessAuthenticatedRoutes(user(false, ["google.com", "password"]))
    ).toBe(true)
    expect(
      canAccessAuthenticatedRoutes(user(false, ["apple.com", "password"]))
    ).toBe(true)
  })

  it("blocks missing users", () => {
    expect(canAccessAuthenticatedRoutes(null)).toBe(false)
  })

  // Sign in with Bittensor (DITTO-2803): the backend creates a Firebase user
  // with no email and no provider and signs it in with a custom token.
  it("admits a wallet-only account, which has no email to verify", () => {
    const wallet = { ...user(false, [])!, isAnonymous: false }
    expect(isWalletOnlyAccount(wallet)).toBe(true)
    expect(requiresEmailVerificationForAccess(wallet)).toBe(false)
    expect(canAccessAuthenticatedRoutes(wallet)).toBe(true)
  })

  it("does not admit an anonymous session as a wallet account", () => {
    const anonymous = { ...user(false, [])!, isAnonymous: true }
    expect(isWalletOnlyAccount(anonymous)).toBe(false)
    expect(canAccessAuthenticatedRoutes(anonymous)).toBe(false)
  })

  it("still gates an unverified password account", () => {
    const password = { ...user(false, ["password"])!, isAnonymous: false }
    expect(isWalletOnlyAccount(password)).toBe(false)
    expect(canAccessAuthenticatedRoutes(password)).toBe(false)
  })
})
