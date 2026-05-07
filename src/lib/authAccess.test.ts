import { describe, expect, it } from "vitest"
import {
  canAccessAuthenticatedRoutes,
  hasNonPasswordProvider,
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

  it("blocks missing users", () => {
    expect(canAccessAuthenticatedRoutes(null)).toBe(false)
  })
})
