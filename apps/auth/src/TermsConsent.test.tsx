import "@testing-library/jest-dom/vitest"
import { cleanup, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import App from "./App"
import type { AuthPageData } from "./contracts"

afterEach(cleanup)

function page(overrides: Partial<AuthPageData> = {}): AuthPageData {
  return {
    path: "/oauth/consent",
    returnTo: "/oauth/consent?client_id=fixture-client",
    csrfToken: "qa-csrf",
    error: null,
    microsoftEnabled: false,
    appURL: "https://pr-1-app.heyditto.ai/",
    apiURL: "https://pr-1-api.heyditto.ai",
    session: {
      userID: "person-a",
      email: "a@fixture.invalid",
      emailVerified: true,
      canAccess: true,
      accounts: [],
    },
    oauth: {
      params: {
        client_id: "fixture-client",
        redirect_uri: "https://example.test/callback",
        response_type: "code",
        state: "qa",
        code_challenge: "qa",
        code_challenge_method: "S256",
        scope: "memory:read memory:write",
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
    consentStep: {
      action: "/auth/oauth/accept-terms",
      terms: {
        id: 7,
        content:
          "# Terms of Service\n\nYou keep **your** content & data.\n\n" +
          "2. Second point\n3. Third point\n\n" +
          "<script>window.__pwned = true</script>\n\n" +
          "[Contact](mailto:legal@example.test) or [this](javascript:alert(1)).",
      },
      firstAcceptance: false,
      replay: [
        ["agent_ids", "main"],
        ["connection_name", 'Claude "work"'],
        ["session_cooldown_seconds", "600"],
      ],
    },
    ...overrides,
  }
}

describe("Terms + AI consent step on the auth surface (DITTO-2792)", () => {
  it("shows the app's consent step instead of the approval form", () => {
    render(() => <App page={page()} />)
    const step = screen.getByTestId("auth-terms-consent")
    expect(
      within(step).getByRole("heading", { name: "Meet Ditto" })
    ).toBeVisible()
    expect(step).toHaveTextContent(
      "I agree to the Terms of Service and consent to Ditto sending my messages, uploads, voice data, and relevant app context to Ditto and selected AI providers to provide the service, as described here."
    )
    expect(step).toHaveTextContent(
      "Continuing also confirms you're 18 or older."
    )
    // The approval form is not on the page: nothing can be approved before
    // consent is recorded, and nothing auto-continues.
    expect(screen.queryByTestId("auth-oauth-consent")).toBeNull()
    expect(document.querySelector("[data-auth-auto-continue]")).toBeNull()
    expect(
      document.querySelector('form[action="/auth/oauth/approve"]')
    ).toBeNull()
  })

  it("posts agreement with the original decision's fields to accept-terms", () => {
    render(() => <App page={page()} />)
    const form = document.querySelector<HTMLFormElement>(
      'form[action="/auth/oauth/accept-terms"]'
    )!
    expect(form).not.toBeNull()
    expect(form.method).toBe("post")
    const data = new FormData(form)
    expect(data.get("csrfToken")).toBe("qa-csrf")
    expect(data.get("actingUserID")).toBe("person-a")
    expect(data.get("returnTo")).toBe("/oauth/consent?client_id=fixture-client")
    expect(data.getAll("agent_ids")).toEqual(["main"])
    expect(data.get("connection_name")).toBe('Claude "work"')
    expect(data.get("session_cooldown_seconds")).toBe("600")
    // Agreement names the Terms document it was shown.
    expect(data.get("terms_id")).toBe("7")

    const box = screen.getByRole("checkbox", {
      name: "I agree to the Terms of Service and to AI processing, and I'm 18 or older.",
    })
    expect(box).toBeRequired()
    expect(box).not.toBeChecked()
    expect(box).toHaveAttribute("name", "consent_agreed")
    expect(box).toHaveAttribute("value", "yes")

    const decline = screen.getByRole("button", { name: "Decline and sign out" })
    expect(decline).toHaveAttribute("formaction", "/auth/logout")
    expect(decline).toHaveAttribute("formnovalidate")
    expect(decline).toHaveAttribute("name", "userID")
    expect(decline).toHaveAttribute("value", "person-a")
    expect(screen.getByRole("button", { name: "Continue" })).toHaveAttribute(
      "type",
      "submit"
    )
  })

  it("renders the Terms as text, never as markup or script links", () => {
    render(() => <App page={page()} />)
    const terms = screen.getByTestId("auth-terms-text")
    expect(
      within(terms).getByRole("heading", { name: "Terms of Service" })
    ).toBeInTheDocument()
    expect(terms).toHaveTextContent("You keep your content & data.")
    expect(terms.querySelector("script")).toBeNull()
    expect(terms).toHaveTextContent("<script>window.__pwned = true</script>")
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined()
    expect(
      within(terms).getByRole("link", { name: "Contact" })
    ).toHaveAttribute("href", "mailto:legal@example.test")
    expect(within(terms).queryByRole("link", { name: "this" })).toBeNull()
    // An ordered list keeps the number the Markdown starts it at.
    expect(terms.querySelector("ol")).toHaveAttribute("start", "2")
    expect(terms).toHaveTextContent("this")
  })

  it("offers signup emails only on a first acceptance", () => {
    render(() => <App page={page()} />)
    expect(screen.queryByText("Emails from Ditto")).toBeNull()
    expect(
      document.querySelector('input[name="email_choices_shown"]')
    ).toBeNull()
    cleanup()

    const first = page()
    first.consentStep = { ...first.consentStep!, firstAcceptance: true }
    render(() => <App page={first} />)
    expect(screen.getByText("Emails from Ditto")).toBeInTheDocument()
    const optIn = screen.getByRole("checkbox", {
      name: "Email me product updates and tips for getting more out of Ditto. Unsubscribe anytime.",
    })
    expect(optIn).toHaveAttribute("name", "email_updates")
    expect(optIn).not.toBeChecked()
    // The form says the choices were shown, so the server may record them.
    const form = document.querySelector<HTMLFormElement>(
      'form[action="/auth/oauth/accept-terms"]'
    )!
    expect(new FormData(form).get("email_choices_shown")).toBe("yes")
  })

  it("says when the Terms could not load, and shows only safe error copy", () => {
    const failed = page({
      error: {
        message:
          "We couldn't save your agreement. Try again. If it keeps failing, check your connection: a VPN or firewall can block Ditto.",
        referenceId: "fixture-ref",
      },
    })
    failed.consentStep = { ...failed.consentStep!, terms: null }
    render(() => <App page={failed} />)
    expect(
      screen.getByText(
        "The Terms of Service couldn't load. Check your connection and try again."
      )
    ).toBeInTheDocument()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("We couldn't save your agreement.")
    expect(alert).toHaveTextContent("fixture-ref")
  })

  it("keeps an app's access request behind the same step", () => {
    const app = page({
      path: "/apps/consent/fixture-request",
      returnTo: "/apps/consent/fixture-request",
      oauth: undefined,
      appConsent: {
        consentID: "fixture-request",
        appID: "fixture-app",
        appName: "Fixture Application",
        adminEmail: "admin@fixture.invalid",
        status: "pending",
        requestedScopes: ["memories:read:main"],
        approvedScopes: [],
        state: "",
        callbackStatus: "",
        expiresAt: "2026-11-14T00:00:00Z",
        consumedAt: "",
      },
    })
    app.consentStep = {
      ...app.consentStep!,
      action: "/auth/consent/accept-terms",
      replay: [["approved_scope", "memories:read:main"]],
    }
    render(() => <App page={app} />)
    expect(screen.queryByTestId("auth-app-consent")).toBeNull()
    const form = document.querySelector<HTMLFormElement>(
      'form[action="/auth/consent/accept-terms"]'
    )!
    expect(new FormData(form).getAll("approved_scope")).toEqual([
      "memories:read:main",
    ])
  })

  it("says which linked accounts still have to agree for themselves", () => {
    const done = page({
      consentStep: undefined,
      result: {
        kind: "link-incomplete",
        redirectURL: "https://example.test/callback?code=x",
        failedAccounts: [],
        consentAccounts: ["b@fixture.invalid"],
      },
    })
    render(() => <App page={done} />)
    expect(screen.getByTestId("auth-link-needs-consent")).toHaveTextContent(
      "these accounts have not agreed to Ditto's Terms of Service and AI processing yet"
    )
    expect(screen.getByText("b@fixture.invalid")).toBeInTheDocument()
    expect(screen.queryByText(/could not be added/)).toBeNull()
  })
})
