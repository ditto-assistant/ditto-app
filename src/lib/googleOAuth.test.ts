import { afterEach, describe, expect, it } from "vitest"
import {
  clearGoogleNativeOAuthPendingFlow,
  consumeGoogleNativeOAuthPendingFlow,
  createGoogleNativeCallbackURL,
  getGoogleNativeOAuthPendingFlow,
  getGoogleRedirectUri,
  GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
  parseGoogleOAuthCallbackSearch,
  parseGoogleOAuthCallbackURL,
  saveGoogleNativeOAuthPendingFlow,
} from "./googleOAuth"

describe("googleOAuth helpers", () => {
  afterEach(() => {
    clearGoogleNativeOAuthPendingFlow()
  })

  it("uses the hosted callback URL for native OAuth", () => {
    expect(getGoogleRedirectUri(true, "capacitor://localhost")).toBe(
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL
    )
  })

  it("uses the current origin for web OAuth", () => {
    expect(getGoogleRedirectUri(false, "http://localhost:3000")).toBe(
      "http://localhost:3000/google/callback"
    )
  })

  it("parses the hosted callback URL", () => {
    expect(
      parseGoogleOAuthCallbackURL(
        "https://assistant.heyditto.ai/google/callback?code=abc&state=xyz"
      )
    ).toEqual({ code: "abc", state: "xyz", error: null })
  })

  it("parses the native custom-scheme callback URL", () => {
    expect(
      parseGoogleOAuthCallbackURL(
        "ai.omniaura.ditto://google/callback?code=abc&state=xyz"
      )
    ).toEqual({ code: "abc", state: "xyz", error: null })
  })

  it("parses callback search params independent of origin", () => {
    expect(parseGoogleOAuthCallbackSearch("?code=abc&state=xyz")).toEqual({
      code: "abc",
      state: "xyz",
      error: null,
    })
  })

  it("rejects unrelated URLs", () => {
    expect(
      parseGoogleOAuthCallbackURL(
        "https://assistant.heyditto.ai/github/callback?code=abc"
      )
    ).toBeNull()
    expect(parseGoogleOAuthCallbackURL("not a url")).toBeNull()
  })

  it("creates a custom-scheme callback URL with the original query", () => {
    expect(createGoogleNativeCallbackURL("?code=abc&state=xyz")).toBe(
      "ai.omniaura.ditto://google/callback?code=abc&state=xyz"
    )
  })

  it("stores and consumes a pending native OAuth flow", () => {
    saveGoogleNativeOAuthPendingFlow({
      userId: "user-1",
      redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      createdAt: 1_000,
    })

    expect(getGoogleNativeOAuthPendingFlow(2_000)).toEqual({
      userId: "user-1",
      redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      createdAt: 1_000,
    })
    expect(consumeGoogleNativeOAuthPendingFlow(2_000)).toEqual({
      userId: "user-1",
      redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      createdAt: 1_000,
    })
    expect(getGoogleNativeOAuthPendingFlow(2_000)).toBeNull()
  })

  it("expires stale pending native OAuth flows", () => {
    saveGoogleNativeOAuthPendingFlow({
      userId: "user-1",
      redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      createdAt: 1_000,
    })

    expect(getGoogleNativeOAuthPendingFlow(11 * 60 * 1000 + 1_000)).toBeNull()
  })
})
