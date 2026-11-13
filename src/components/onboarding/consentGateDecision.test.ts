import { describe, expect, it } from "vitest"
import { decideConsentGate, linkNamesOtherAPIBase } from "./consentGateDecision"

const base = {
  authLoading: false,
  signedIn: true,
  termsKnown: true,
  termsAccepted: false,
  termsError: false,
  aiKnown: true,
  aiAccepted: false,
}

describe("decideConsentGate", () => {
  it("waits for sign-in to settle before rendering anything", () => {
    expect(decideConsentGate({ ...base, authLoading: true })).toBe("wait")
  })

  it("lets a signed-out visitor see the page, which signs them in", () => {
    expect(decideConsentGate({ ...base, signedIn: false })).toBe("open")
  })

  it("opens only when both the Terms and the AI consent are accepted", () => {
    expect(
      decideConsentGate({ ...base, termsAccepted: true, aiAccepted: true })
    ).toBe("open")
    expect(decideConsentGate({ ...base, termsAccepted: true })).toBe("consent")
    expect(decideConsentGate({ ...base, aiAccepted: true })).toBe("consent")
    expect(decideConsentGate(base)).toBe("consent")
  })

  it("never opens on an unknown status", () => {
    expect(decideConsentGate({ ...base, termsKnown: false })).toBe("wait")
    expect(decideConsentGate({ ...base, aiKnown: false })).toBe("wait")
    // An accepted answer from the cache still opens while the other loads.
    expect(
      decideConsentGate({
        ...base,
        termsKnown: false,
        termsAccepted: true,
        aiAccepted: true,
      })
    ).toBe("open")
  })

  it("asks for consent when the Terms cannot be read, rather than opening", () => {
    expect(
      decideConsentGate({ ...base, termsKnown: false, termsError: true })
    ).toBe("consent")
  })
})

describe("linkNamesOtherAPIBase", () => {
  const own = "https://api.heyditto.ai"
  it("is false without an override or when it names this app's own backend", () => {
    expect(linkNamesOtherAPIBase("", own)).toBe(false)
    expect(linkNamesOtherAPIBase("?client_id=x", own)).toBe(false)
    expect(
      linkNamesOtherAPIBase("?_api_base=https://api.heyditto.ai", own)
    ).toBe(false)
  })

  it("is true for a trusted lane API", () => {
    expect(
      linkNamesOtherAPIBase(
        "?_api_base=https%3A%2F%2Fstaging-api.heyditto.ai",
        own
      )
    ).toBe(true)
  })

  it("ignores a host the app does not trust", () => {
    expect(
      linkNamesOtherAPIBase("?_api_base=https://evil.example.com", own)
    ).toBe(false)
  })
})
