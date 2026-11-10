import { describe, expect, it } from "vitest"
import { connectionLastsUntilRevoked } from "./oauthConsent"

// DITTO-2489: the consent screen promises "until you disconnect it" only
// when the backend says a never-expiring consent really gets no expiry.
describe("connectionLastsUntilRevoked", () => {
  it("is true only for an explicit backend yes", () => {
    expect(
      connectionLastsUntilRevoked({ oauth_connections_until_revoked: true })
    ).toBe(true)
    const notYes: Array<Record<string, boolean> | null | undefined> = [
      undefined,
      null,
      {},
      { oauth_connections_until_revoked: false },
      { oauth_grants_never_expire: true },
    ]
    for (const features of notYes) {
      expect(connectionLastsUntilRevoked(features)).toBe(false)
    }
  })
})
