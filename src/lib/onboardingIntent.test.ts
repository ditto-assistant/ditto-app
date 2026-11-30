import { describe, expect, it } from "vitest"
import {
  campaignOfDestination,
  detectBrowserContext,
  directAcquisitionDestination,
  isGoogleDocsNotionDestination,
  onboardingDestination,
  onboardingSignupPath,
  parseOnboardingAcquisition,
  stableOnboardingCreateKey,
} from "./onboardingIntent"

describe("onboarding intent handoff", () => {
  it("keeps only bounded acquisition context in the signup redirect", () => {
    const params = new URLSearchParams({
      template: "google-docs-notion",
      intent: "docs-to-notion",
      utm_campaign: "launch_search",
      email: "secret@example.com",
      redirect: "https://evil.example",
    })
    expect(onboardingDestination(params)).toBe(
      "/onboarding?template=google-docs-notion&intent=docs-to-notion&utm_campaign=launch_search"
    )
    expect(decodeURIComponent(onboardingSignupPath(params))).toContain(
      "redirect=/onboarding?template=google-docs-notion"
    )
  })

  it("drops oversized and malformed values", () => {
    const acquisition = parseOnboardingAcquisition(
      new URLSearchParams({
        template: "../../admin",
        audience: "a".repeat(121),
        utm_campaign: "https://evil.example/?email=a@b.com",
        utm_source: "search",
      })
    )
    expect(acquisition).toEqual({ utm_source: "search" })
  })

  it("keeps retries stable and isolates account switches", () => {
    const acquisition = { template: "google-docs-notion" }
    const first = stableOnboardingCreateKey(
      "user-a",
      "google-docs-notion",
      acquisition
    )
    expect(
      stableOnboardingCreateKey("user-a", "google-docs-notion", acquisition)
    ).toBe(first)
    expect(
      stableOnboardingCreateKey("user-b", "google-docs-notion", acquisition)
    ).not.toBe(first)
  })

  it("recognizes only the promised internal template destination", () => {
    expect(
      isGoogleDocsNotionDestination(
        "/onboarding?template=google-docs-notion&intent=docs-to-notion"
      )
    ).toBe(true)
    expect(
      isGoogleDocsNotionDestination(
        "//evil.example/onboarding?template=google-docs-notion"
      )
    ).toBe(false)
  })
})

describe("campaignOfDestination", () => {
  it("reads only allowlisted campaign tags from an onboarding destination", () => {
    expect(
      campaignOfDestination(
        "/onboarding?intent=tell-once&landing=home-xad-05&utm_source=x&utm_medium=paid_social&utm_campaign=nov26_static&utm_content=xad-05"
      )
    ).toEqual({
      utm_source: "x",
      utm_medium: "paid_social",
      utm_campaign: "nov26_static",
      utm_content: "xad-05",
      intent: "tell-once",
    })
    // An intent the app does not know is reported as "other", not its text.
    expect(
      campaignOfDestination(
        "/onboarding?intent=jane-smith-divorce-lawyer&utm_campaign=nov26_static"
      )
    ).toEqual({ utm_campaign: "nov26_static", intent: "other" })
    expect(campaignOfDestination("/onboarding?landing=home")).toEqual({})
    expect(
      campaignOfDestination("/settings?utm_campaign=nov26_static")
    ).toEqual({})
    expect(
      campaignOfDestination("https://evil.example/onboarding?utm_campaign=x")
    ).toEqual({})
    expect(
      campaignOfDestination("/onboarding?utm_campaign=%3Cscript%3E")
    ).toEqual({})
  })
})

describe("directAcquisitionDestination", () => {
  it("preserves top-level campaign params on /signup as an /onboarding destination", () => {
    expect(
      directAcquisitionDestination(
        new URLSearchParams(
          "utm_source=x&utm_medium=paid_social&utm_campaign=nov26_static&utm_content=xad-01"
        )
      )
    ).toBe(
      "/onboarding?utm_source=x&utm_medium=paid_social&utm_campaign=nov26_static&utm_content=xad-01"
    )
    expect(directAcquisitionDestination(new URLSearchParams(""))).toBe("")
    expect(
      directAcquisitionDestination(new URLSearchParams("email=a@b.com"))
    ).toBe("")
    expect(
      directAcquisitionDestination(
        new URLSearchParams("utm_source=email&landing=home")
      )
    ).toBe("")
  })
})

describe("detectBrowserContext", () => {
  it("classifies X in-app WebView, other mobile in-app browsers, and normal browsers", () => {
    expect(
      detectBrowserContext(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Twitter for iPhone"
      )
    ).toBe("x_in_app")
    expect(
      detectBrowserContext(
        "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 TwitterAndroid"
      )
    ).toBe("x_in_app")
    expect(
      detectBrowserContext(
        "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Instagram 350.0"
      )
    ).toBe("in_app")
    expect(
      detectBrowserContext(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
      )
    ).toBe("browser")
    expect(detectBrowserContext("")).toBe("browser")
  })
})
