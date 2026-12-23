import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthCredential,
  OAuthProvider,
  TwitterAuthProvider,
} from "firebase/auth"
import { describe, expect, it, vi } from "vitest"

// test-setup mocks firebase/auth globally; this file needs the real SDK.
vi.unmock("firebase/auth")

/**
 * The browser page sends `credential.toJSON()` and the desktop renderer
 * rebuilds it with `OAuthCredential.fromJSON` before `signInWithCredential`.
 * These run the real Firebase SDK, so a field the round trip drops (X's
 * OAuth 1.0a secret, Apple's nonce or pending token) fails here.
 */
function roundTrip(credential: OAuthCredential) {
  const rebuilt = OAuthCredential.fromJSON(
    JSON.parse(JSON.stringify(credential.toJSON()))
  )
  expect(rebuilt).toBeInstanceOf(OAuthCredential)
  return rebuilt!
}

describe("desktop sign-in credential round trip", () => {
  it("keeps Google's ID and access tokens", () => {
    const rebuilt = roundTrip(GoogleAuthProvider.credential("id", "access"))
    expect(rebuilt.providerId).toBe("google.com")
    expect(rebuilt.idToken).toBe("id")
    expect(rebuilt.accessToken).toBe("access")
  })

  it("keeps GitHub's access token", () => {
    const rebuilt = roundTrip(GithubAuthProvider.credential("gh-token"))
    expect(rebuilt.providerId).toBe("github.com")
    expect(rebuilt.accessToken).toBe("gh-token")
  })

  it("keeps X's OAuth 1.0a token and secret", () => {
    const rebuilt = roundTrip(TwitterAuthProvider.credential("tw", "secret"))
    expect(rebuilt.providerId).toBe("twitter.com")
    expect(rebuilt.accessToken).toBe("tw")
    expect(rebuilt.secret).toBe("secret")
  })

  it("keeps Apple's ID token and nonce", () => {
    const rebuilt = roundTrip(
      new OAuthProvider("apple.com").credential({
        idToken: "apple-id",
        rawNonce: "nonce",
      })
    )
    expect(rebuilt.providerId).toBe("apple.com")
    expect(rebuilt.idToken).toBe("apple-id")
    expect(rebuilt.toJSON()).toMatchObject({ nonce: "nonce" })
  })

  it("keeps a pending token, which popup results for Apple can carry", () => {
    const original = OAuthCredential.fromJSON({
      providerId: "apple.com",
      signInMethod: "apple.com",
      pendingToken: "pending",
    })!
    expect(roundTrip(original).toJSON()).toMatchObject({
      pendingToken: "pending",
    })
  })
})
