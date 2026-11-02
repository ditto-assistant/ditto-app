/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ReferredBy } from "@/api/referrals"
import ReferralInviteNote from "./ReferralInviteNote"

const B = 1_000_000_000

const mocks = vi.hoisted(() => ({
  referredBy: null as unknown,
}))

vi.mock("@/hooks/useReferrals", () => ({
  useReferrals: () => ({
    query: {},
    data: () => ({ referredBy: mocks.referredBy }),
  }),
}))

const offer = [
  { planTier: 1, planName: "Spark", refereeTokens: 2.5 * B },
  { planTier: 2, planName: "Strong", refereeTokens: 5 * B },
  { planTier: 4, planName: "Legend", refereeTokens: 50 * B },
]

const renderNote = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <ReferralInviteNote />
    </TranslationProvider>
  ))

beforeEach(() => {
  mocks.referredBy = null
})
afterEach(cleanup)

describe("ReferralInviteNote", () => {
  it("names the inviter and the credit range while the referral is attributed", () => {
    mocks.referredBy = {
      inviter: "maya",
      status: "attributed",
      offer,
    } satisfies ReferredBy
    renderNote()
    const note = screen.getByRole("note")
    expect(note).toHaveTextContent("Invited by @maya")
    expect(note).toHaveTextContent(
      "Subscribe and get $2.50 to $50.00 back in credits."
    )
    expect(note).toHaveTextContent("Flex: $2.50")
    expect(note).toHaveTextContent("Plus: $5.00")
    expect(note).toHaveTextContent("Legend: $50.00")
  })

  it("falls back to 'a friend' without a handle", () => {
    mocks.referredBy = {
      inviter: "",
      status: "attributed",
      offer: [offer[0]],
    } satisfies ReferredBy
    renderNote()
    const note = screen.getByRole("note")
    expect(note).toHaveTextContent("Invited by a friend")
    expect(note).toHaveTextContent("Subscribe and get $2.50 back in credits.")
  })

  it.each(["converted", "qualified", "stayed", "expired", "disqualified"])(
    "renders nothing once the referral is %s",
    (status) => {
      mocks.referredBy = { inviter: "maya", status, offer }
      renderNote()
      expect(screen.queryByRole("note")).toBeNull()
    }
  )

  it("renders nothing for an account nobody referred", () => {
    renderNote()
    expect(screen.queryByRole("note")).toBeNull()
  })
})
