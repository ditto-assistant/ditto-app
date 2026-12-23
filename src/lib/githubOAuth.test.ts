import { describe, expect, it } from "vitest"
import {
  createGitHubCallbackMessage,
  createGitHubNativeCallbackURL,
  getGitHubRedirectUri,
  GITHUB_NATIVE_HTTPS_CALLBACK_URL,
  isAllowedGitHubReturnOrigin,
  parseGitHubCallbackMessage,
  parseGitHubOAuthCallbackURL,
} from "./githubOAuth"

describe("githubOAuth helpers", () => {
  it("uses the hosted callback URL for native OAuth", () => {
    expect(getGitHubRedirectUri(true, "capacitor://localhost")).toBe(
      GITHUB_NATIVE_HTTPS_CALLBACK_URL
    )
  })

  it("uses the exact registered callback for preview web OAuth", () => {
    expect(
      getGitHubRedirectUri(
        false,
        "https://ditto-app-dev--pr2097-nallen-github-connec-jwu0zev7.web.app"
      )
    ).toBe(GITHUB_NATIVE_HTTPS_CALLBACK_URL)
  })

  it("uses the registered callback directly on the production origin", () => {
    expect(getGitHubRedirectUri(false, "https://assistant.heyditto.ai")).toBe(
      GITHUB_NATIVE_HTTPS_CALLBACK_URL
    )
  })

  it("only allows callback returns to trusted Ditto origins", () => {
    expect(isAllowedGitHubReturnOrigin("https://v2.heyditto.ai")).toBe(true)
    expect(isAllowedGitHubReturnOrigin("https://staging-app.heyditto.ai")).toBe(
      true
    )
    expect(isAllowedGitHubReturnOrigin("https://pr-3856-app.heyditto.ai")).toBe(
      true
    )
    expect(
      isAllowedGitHubReturnOrigin("https://ditto-app-dev--preview.web.app")
    ).toBe(true)
    expect(isAllowedGitHubReturnOrigin("http://localhost:3000")).toBe(true)
    expect(
      isAllowedGitHubReturnOrigin(
        "https://ditto-app-dev--preview.web.app.attacker.example"
      )
    ).toBe(false)
    expect(isAllowedGitHubReturnOrigin("https://attacker.example")).toBe(false)
  })

  it("rejects preview origin lookalikes in the callback handshake", () => {
    for (const origin of [
      "http://ditto-app-dev--preview.web.app",
      "https://user@ditto-app-dev--preview.web.app",
      "https://ditto-app-dev--preview.web.app/extra",
      "http://pr-3856-app.heyditto.ai",
      "https://pr-3856-app.heyditto.ai:444",
      "https://pr-3856-app.heyditto.ai.attacker.example",
      "https://pr-0-app.heyditto.ai",
    ]) {
      expect(isAllowedGitHubReturnOrigin(origin)).toBe(false)
    }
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

  it("creates a callback message for a GitHub App installation", () => {
    expect(
      createGitHubCallbackMessage(
        "?installation_id=123&setup_action=install&state=account-1"
      )
    ).toEqual({
      type: "github-oauth-callback",
      code: null,
      state: "account-1",
      error: null,
      installationId: "123",
      setupAction: "install",
    })
  })

  it("rejects malformed callback messages", () => {
    expect(
      parseGitHubCallbackMessage({
        type: "github-oauth-callback",
        code: null,
        state: null,
        error: null,
        installationId: 123,
        setupAction: "install",
      })
    ).toBeNull()
  })
})
