import { describe, expect, it } from "vitest"
import { decideOnboardingGate } from "./onboardingGateDecision"

const base = {
  tosKnown: true,
  tosAccepted: true,
  profileSettled: true,
  finished: false,
  conversationCount: 0 as number | null,
  path: "/",
  search: "",
}

describe("decideOnboardingGate", () => {
  it("waits until the terms and the onboarding record are known", () => {
    expect(decideOnboardingGate({ ...base, tosKnown: false }).kind).toBe("wait")
    expect(decideOnboardingGate({ ...base, profileSettled: false }).kind).toBe(
      "wait"
    )
  })

  it("meets a brand-new account at home with the welcome modal", () => {
    // Terms still owed: the modal collects them.
    expect(decideOnboardingGate({ ...base, tosAccepted: false })).toEqual({
      kind: "onboarding",
      needsTerms: true,
    })
    expect(decideOnboardingGate(base)).toEqual({
      kind: "onboarding",
      needsTerms: false,
    })
  })

  it("never pulls an account with history, or a finished one, into setup", () => {
    expect(decideOnboardingGate({ ...base, conversationCount: 3 }).kind).toBe(
      "stay"
    )
    expect(decideOnboardingGate({ ...base, finished: true }).kind).toBe("stay")
  })

  it("asks an established account only to re-accept the terms, then returns", () => {
    expect(
      decideOnboardingGate({
        ...base,
        tosAccepted: false,
        conversationCount: 12,
        path: "/chat/abc",
        search: "?graph=x",
      })
    ).toEqual({ kind: "terms", returnTo: "/chat/abc?graph=x" })
    expect(
      decideOnboardingGate({ ...base, tosAccepted: false, finished: true })
    ).toEqual({ kind: "terms", returnTo: "/" })
  })

  it("keeps a fresh account's deep link: terms first, then the destination", () => {
    expect(
      decideOnboardingGate({
        ...base,
        tosAccepted: false,
        path: "/settings/apps",
      })
    ).toEqual({ kind: "terms", returnTo: "/settings/apps" })
    expect(decideOnboardingGate({ ...base, path: "/settings/apps" }).kind).toBe(
      "stay"
    )
  })

  it("waits for the history count before deciding a home visit", () => {
    expect(
      decideOnboardingGate({ ...base, conversationCount: null }).kind
    ).toBe("wait")
    expect(
      decideOnboardingGate({
        ...base,
        tosAccepted: false,
        conversationCount: null,
      }).kind
    ).toBe("wait")
  })
  it("resumes an unfinished paid-ad setup on /onboarding, from home only", () => {
    const crossTool = { ...base, crossTool: true }
    expect(decideOnboardingGate(crossTool)).toEqual({ kind: "cross-tool" })
    // Before the Terms too: /onboarding collects them first.
    expect(decideOnboardingGate({ ...crossTool, tosAccepted: false })).toEqual({
      kind: "cross-tool",
    })
    // History does not stop it: the person started this setup from an ad.
    expect(
      decideOnboardingGate({ ...crossTool, conversationCount: 3 })
    ).toEqual({
      kind: "cross-tool",
    })
    // Finished or skipped setups, and deep links, are left alone.
    expect(decideOnboardingGate({ ...crossTool, finished: true }).kind).toBe(
      "stay"
    )
    expect(decideOnboardingGate({ ...crossTool, path: "/settings" }).kind).toBe(
      "stay"
    )
    expect(
      decideOnboardingGate({ ...crossTool, profileSettled: false }).kind
    ).toBe("wait")
  })
})
