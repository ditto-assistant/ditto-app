import { describe, expect, it } from "vitest"
import { redactAnalyticsPath } from "./analyticsPrivacy"
import {
  mapAuthActionError,
  parseAuthActionParams,
  safeContinueDestination,
  signInLinkLoginDestination,
} from "./authAction"
import { isShellPath } from "./liveDestinations"

describe("parseAuthActionParams", () => {
  it("parses supported Firebase action modes and codes", () => {
    expect(
      parseAuthActionParams(
        "?mode=resetPassword&oobCode=abc123&continueUrl=https%3A%2F%2Fapp.heyditto.ai%2Flogin&lang=en"
      )
    ).toEqual({
      mode: "resetPassword",
      oobCode: "abc123",
      continueUrl: "https://app.heyditto.ai/login",
      lang: "en",
    })
  })

  it("treats unknown or missing modes as null", () => {
    expect(parseAuthActionParams("?mode=unknown&oobCode=abc").mode).toBeNull()
    expect(parseAuthActionParams("").mode).toBeNull()
  })
})

describe("safeContinueDestination", () => {
  const origin = "https://app.heyditto.ai"

  it("keeps same-origin paths as internal routes", () => {
    expect(
      safeContinueDestination(
        "https://app.heyditto.ai/settings?tab=account#top",
        origin
      )
    ).toEqual({
      kind: "internal",
      path: "/settings?tab=account#top",
    })
  })

  it("allows trusted first-party heyditto.ai and PR preview HTTPS origins", () => {
    expect(
      safeContinueDestination("https://auth.heyditto.ai/login", origin)
    ).toEqual({
      kind: "external",
      href: "https://auth.heyditto.ai/login",
    })
    expect(
      safeContinueDestination(
        "https://ditto-app-dev--pr4461-preview-abc.web.app/login",
        origin
      )
    ).toEqual({
      kind: "external",
      href: "https://ditto-app-dev--pr4461-preview-abc.web.app/login",
    })
  })

  it.each([
    "https://evil.example/phish",
    "https://random-project.web.app/login",
    "https://evil-site--pr1-abc.web.app/login",
    "https://ditto-app-dev.firebaseapp.com/login",
    "http://app.heyditto.ai/login",
    "http://localhost:3000/login",
    "https://heyditto.ai.evil.example/login",
    "//evil.example/phish",
    "/\\evil.example/phish",
    "javascript:alert(1)",
  ])("rejects untrusted continueUrl (%s)", (bad) => {
    expect(safeContinueDestination(bad, origin)).toBeNull()
  })
})

describe("signInLinkLoginDestination", () => {
  it("preserves Firebase sign-in link params and hoists safe nested redirect paths", () => {
    const dest = signInLinkLoginDestination(
      "?apiKey=key&oobCode=code123&mode=signIn&lang=en&continueUrl=https%3A%2F%2Fapp.heyditto.ai%2Flogin%3Fredirect%3D%252Fsettings",
      "https://app.heyditto.ai"
    )
    const parsed = new URL(dest, "https://app.heyditto.ai")
    expect(parsed.pathname).toBe("/login")
    expect(parsed.searchParams.get("oobCode")).toBe("code123")
    expect(parsed.searchParams.get("mode")).toBe("signIn")
    expect(parsed.searchParams.get("redirect")).toBe("/settings")
  })

  it("preserves signup invite parameters when continueUrl targets /signup", () => {
    const dest = signInLinkLoginDestination(
      "?oobCode=code123&mode=signIn&continueUrl=https%3A%2F%2Fapp.heyditto.ai%2Fsignup%3Finvite%3Dabc",
      "https://app.heyditto.ai"
    )
    const parsed = new URL(dest, "https://app.heyditto.ai")
    expect(parsed.pathname).toBe("/login")
    expect(parsed.searchParams.get("oobCode")).toBe("code123")
    expect(parsed.searchParams.get("redirect")).toBe("/signup?invite=abc")
  })

  it("drops unsafe external continueUrl redirects", () => {
    const dest = signInLinkLoginDestination(
      "?oobCode=code123&mode=signIn&continueUrl=https%3A%2F%2Fevil.example%2Fpwn",
      "https://app.heyditto.ai"
    )
    const parsed = new URL(dest, "https://app.heyditto.ai")
    expect(parsed.pathname).toBe("/login")
    expect(parsed.searchParams.get("redirect")).toBeNull()
  })
})

describe("mapAuthActionError", () => {
  it("maps known Firebase action error codes without exposing raw text", () => {
    expect(
      mapAuthActionError(
        Object.assign(new Error("raw internal"), {
          code: "auth/expired-action-code",
        }),
        "resetPassword"
      )
    ).toContain("expired")

    expect(
      mapAuthActionError(new Error("SECRET_STACK"), "resetPassword")
    ).not.toContain("SECRET_STACK")
  })
})

describe("/auth/action route classifiers", () => {
  it("keeps /auth/action readable in analytics and outside shell routes", () => {
    expect(redactAnalyticsPath("/auth/action")).toBe("/auth/action")
    expect(isShellPath("/auth/action")).toBe(false)
  })
})
