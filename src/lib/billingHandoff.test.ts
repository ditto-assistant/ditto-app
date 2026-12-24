import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  autoTopUpOfferDismissed,
  dismissAutoTopUpOffer,
  markAutoTopUpSetupHandoff,
  noteSubscriptionCheckoutReturn,
  recentSubscriptionCheckoutReturn,
  takeAutoTopUpSetupHandoff,
} from "./billingHandoff"

describe("billing handoff markers", () => {
  beforeEach(() => {
    vi.useRealTimers()
    sessionStorage.clear()
    localStorage.clear()
  })

  it("records only a completed Checkout return to Settings › Usage", () => {
    const ok = new URLSearchParams("success=true&session_id=cs_test_1")
    expect(noteSubscriptionCheckoutReturn(ok, "/settings/general")).toBe(false)
    expect(
      noteSubscriptionCheckoutReturn(
        new URLSearchParams("canceled=true"),
        "/settings/usage"
      )
    ).toBe(false)
    expect(
      noteSubscriptionCheckoutReturn(
        new URLSearchParams("success=true"),
        "/settings/usage"
      )
    ).toBe(false)
    expect(
      noteSubscriptionCheckoutReturn(
        new URLSearchParams("tokenSuccess=true&success=true&session_id=cs_1"),
        "/settings/usage"
      )
    ).toBe(false)
    expect(recentSubscriptionCheckoutReturn()).toBe(false)
    expect(noteSubscriptionCheckoutReturn(ok, "/settings/usage")).toBe(true)
    expect(recentSubscriptionCheckoutReturn()).toBe(true)
  })

  it("expires the Checkout return after two minutes", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-05T12:00:00Z"))
    noteSubscriptionCheckoutReturn(
      new URLSearchParams("success=true&session_id=cs_test_1"),
      "/settings/usage"
    )
    vi.setSystemTime(new Date("2026-11-05T12:02:01Z"))
    expect(recentSubscriptionCheckoutReturn()).toBe(false)
  })

  it("hands a setup return to the same payer once", () => {
    markAutoTopUpSetupHandoff("me:personal")
    expect(takeAutoTopUpSetupHandoff("other:personal")).toBe(false)
    expect(takeAutoTopUpSetupHandoff("me:personal")).toBe(true)
    expect(takeAutoTopUpSetupHandoff("me:personal")).toBe(false)
  })

  it("keeps offer dismissal per account", () => {
    dismissAutoTopUpOffer("me")
    expect(autoTopUpOfferDismissed("me")).toBe(true)
    expect(autoTopUpOfferDismissed("other")).toBe(false)
  })
})
