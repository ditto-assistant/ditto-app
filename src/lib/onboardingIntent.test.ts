import { describe, expect, it } from "vitest"
import {
  isGoogleDocsNotionDestination,
  onboardingDestination,
  onboardingSignupPath,
  parseOnboardingAcquisition,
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
        utm_source: "search",
      })
    )
    expect(acquisition).toEqual({ utm_source: "search" })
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
