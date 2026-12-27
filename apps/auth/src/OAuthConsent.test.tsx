import "@testing-library/jest-dom/vitest"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import OAuthConsent from "./OAuthConsent"
import type { AuthPageData } from "./contracts"

afterEach(cleanup)

describe("retired partner consent on the auth surface", () => {
  it("shows the deployment MCP URL without an approval form or lifetime promise", async () => {
    const page = authPage()
    render(() => <OAuthConsent page={page} />)
    expect(
      await screen.findByRole("heading", { name: "Ditto Partners has moved" })
    ).toBeVisible()
    expect(
      screen.getByText("https://pr-4106-api.heyditto.ai/mcp")
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    expect(
      screen.queryByText(/This connection lasts|This connection stays/)
    ).toBeNull()
    expect(document.querySelector("[data-auth-auto-continue]")).toBeNull()
  })
})

function authPage(): AuthPageData {
  return {
    path: "/oauth/consent",
    returnTo: "/oauth/consent",
    csrfToken: "qa-csrf",
    error: null,
    microsoftEnabled: false,
    appURL: "https://pr-4106-app.heyditto.ai",
    apiURL: "https://pr-4106-api.heyditto.ai",
    session: {
      userID: "preview-pr4106-hero",
      email: "pr4106-hero@preview-test.heyditto.ai",
      emailVerified: true,
      canAccess: true,
      accounts: [],
    },
    oauth: {
      params: {
        client_id: "qa",
        redirect_uri: "https://example.test/callback",
        response_type: "code",
        state: "qa",
        code_challenge: "qa",
        code_challenge_method: "S256",
        scope: "partner:guide offline_access",
        resource: "https://pr-4106-api.heyditto.ai/mcp/partners",
        _api_base: "https://api.heyditto.ai",
      },
      profile: null,
      context: {
        isApp: false,
        allowed: true,
        member: false,
        external: false,
        trusted: false,
      },
      agents: [],
      features: null,
      contextFailed: false,
      agentsFailed: false,
    },
  }
}

it("does not auto-continue a trusted sign-in requesting reports", async () => {
  const page = authPage()
  const oauth = page.oauth!
  oauth.params.scope = "openid profile email"
  delete oauth.params.resource
  oauth.params.required_connectors = "google_analytics"
  oauth.params.optional_connectors = "google_search_console"
  oauth.context = {
    isApp: true,
    allowed: true,
    member: true,
    external: false,
    trusted: true,
    connectorChoices: [
      { provider: "google_analytics", choice: "one", label: "First" },
      { provider: "google_analytics", choice: "two", label: "Second" },
    ],
  }
  render(() => <OAuthConsent page={page} />)
  expect(
    await screen.findByRole("checkbox", { name: "First" })
  ).not.toBeChecked()
  expect(screen.getByRole("checkbox", { name: "Second" })).not.toBeChecked()
  expect(screen.getByText(/your personal Ditto credits/)).toBeTruthy()
  expect(document.querySelector("[data-auth-auto-continue]")).toBeNull()
})

it("shows a single application identity and a scannable permission list for Files", async () => {
  const page = authPage()
  const oauth = page.oauth!
  oauth.params.scope = "openid profile artifacts:app"
  delete oauth.params.resource
  oauth.context = {
    isApp: true,
    allowed: true,
    member: true,
    external: false,
    trusted: false,
  }
  render(() => <OAuthConsent page={page} />)
  const list = await screen.findByRole("list", {
    name: "Requested permissions",
  })
  expect(list.querySelectorAll("li")).toHaveLength(3)
  expect(
    screen.getByRole("heading", { name: /Connect .* with Ditto/ })
  ).toBeVisible()
  expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
  expect(screen.getByRole("button", { name: "Deny" })).toHaveAttribute(
    "formaction",
    "/auth/oauth/deny"
  )
})
