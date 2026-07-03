import { describe, expect, it } from "vitest"
import {
  createGitHubNativeCallbackURL,
  getGitHubRedirectUri,
  GITHUB_NATIVE_HTTPS_CALLBACK_URL,
  parseGitHubOAuthCallbackURL,
} from "./githubOAuth"

describe("githubOAuth helpers", () => {
  it("uses the hosted callback URL for native OAuth", () => {
    expect(getGitHubRedirectUri(true, "capacitor://localhost")).toBe(
      GITHUB_NATIVE_HTTPS_CALLBACK_URL
    )
  })

  it("uses the current origin for web OAuth", () => {
    expect(getGitHubRedirectUri(false, "http://localhost:3000")).toBe(
      "http://localhost:3000/github/callback"
    )
  })

  it("parses the hosted callback URL", () => {
    expect(
      parseGitHubOAuthCallbackURL(
        "https://assistant.heyditto.ai/github/callback?code=abc&state=xyz"
      )
    ).toEqual({ code: "abc", state: "xyz", error: null })
  })

  it("parses the native custom-scheme callback URL", () => {
    expect(
      parseGitHubOAuthCallbackURL(
        "ai.omniaura.ditto://github/callback?code=abc&state=xyz"
      )
    ).toEqual({ code: "abc", state: "xyz", error: null })
  })

  it("rejects unrelated URLs", () => {
    expect(
      parseGitHubOAuthCallbackURL(
        "https://assistant.heyditto.ai/google/callback?code=abc"
      )
    ).toBeNull()
    expect(parseGitHubOAuthCallbackURL("not a url")).toBeNull()
  })

  it("creates a custom-scheme callback URL with the original query", () => {
    expect(createGitHubNativeCallbackURL("?code=abc&state=xyz")).toBe(
      "ai.omniaura.ditto://github/callback?code=abc&state=xyz"
    )
  })
})
