// Shared UI fixtures stay in OAuthConsent.test.tsx; focused helpers live there.
import { describe, expect, it } from "vitest"
import {
  consentScopeLabel,
  grantedConsentScopes,
  skipsConsent,
  usesAgentConnection,
} from "./OAuthConsent"

describe("connector consent scopes", () => {
  it("names metadata access without requesting agent memory or spending", () => {
    const scopes = "openid connection:github:read connection:linear:read"
    expect(usesAgentConnection(scopes)).toBe(false)
    expect(consentScopeLabel("connection:github:read")).toContain(
      "public account identity"
    )
    expect(grantedConsentScopes(scopes, false)).toEqual(scopes.split(" "))
    expect(grantedConsentScopes(scopes + " memory:read", true)).toEqual([
      "memory:read",
    ])
    expect(
      skipsConsent(
        {
          isApp: true,
          allowed: true,
          trusted: true,
          member: true,
          external: false,
        },
        scopes
      )
    ).toBe(false)
  })
})
