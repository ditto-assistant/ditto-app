import { describe, expect, it } from "vitest"
import type { AutoTopUp } from "@/api/autoTopUp"
import type { Memory } from "@/types/memory"
import {
  alreadyPays,
  balanceAsDollars,
  CARD_ASK_AUTO_TOP_UP,
  CARD_ASK_WINDOW_MS,
  cardAskAllowed,
  cardAskFeeCents,
  cardAskStage,
  centsAsDollars,
  chargesNow,
  hasUsefulReply,
} from "./onboardingBillingRules"

const NOW = Date.parse("2026-12-20T12:00:00Z")
const profile = {
  steps: { terms: "completed", "chat-consent": "completed" },
  completedAt: "2026-12-20T11:00:00Z",
  dismissedAt: null,
} as const

const config = (patch: Partial<AutoTopUp> = {}): AutoTopUp => ({
  enabled: false,
  amountCents: 2500,
  thresholdCents: 500,
  monthlyBudgetCents: 0,
  monthlySpentCents: 0,
  monthlyReservedCents: 0,
  pending: false,
  status: "disabled",
  paymentMethodReady: false,
  minimumAmountCents: 500,
  processingFeeCents: 103,
  processingFeeAccepted: false,
  ...patch,
})

const reply = (patch: Partial<Memory> = {}): Memory => ({
  id: "m1",
  timestamp: new Date(NOW),
  input: [{ type: "text", content: "Hi" }],
  output: [{ type: "text", content: "Here is a plan." }],
  ...patch,
})

describe("cardAskAllowed", () => {
  it("allows an account that finished chat setup recently", () => {
    expect(cardAskAllowed(profile, NOW)).toBe(true)
    // Finished in this browser, before the server's timestamp arrived.
    expect(cardAskAllowed({ ...profile, completedAt: "local" }, NOW)).toBe(true)
    // Any other text that is not a date has no age, so it does not count.
    expect(cardAskAllowed({ ...profile, completedAt: "soon" }, NOW)).toBe(false)
  })

  it("refuses accounts outside the current setup flow", () => {
    expect(
      cardAskAllowed({ ...profile, steps: { terms: "completed" } }, NOW)
    ).toBe(false)
    expect(cardAskAllowed({ ...profile, completedAt: null }, NOW)).toBe(false)
    expect(
      cardAskAllowed(
        { ...profile, completedAt: null, dismissedAt: profile.completedAt },
        NOW
      )
    ).toBe(false)
  })

  it.each(["skipped", "completed"] as const)(
    "never asks again after a %s answer",
    (billing) => {
      expect(
        cardAskAllowed(
          { ...profile, steps: { ...profile.steps, billing } },
          NOW
        )
      ).toBe(false)
    }
  )

  it("stops being for new users after two weeks", () => {
    const finished = Date.parse(profile.completedAt)
    expect(cardAskAllowed(profile, finished + CARD_ASK_WINDOW_MS - 1)).toBe(
      true
    )
    expect(cardAskAllowed(profile, finished + CARD_ASK_WINDOW_MS)).toBe(false)
  })
})

describe("hasUsefulReply", () => {
  it("counts answers to the person and to a connected app", () => {
    expect(hasUsefulReply([reply()])).toBe(true)
    expect(hasUsefulReply([reply({ messageOrigin: "app_connected" })])).toBe(
      true
    )
  })

  it("ignores setup cards, saved memories and unfinished replies", () => {
    expect(
      hasUsefulReply([
        reply({ messageOrigin: "system_notification" }),
        reply({ messageOrigin: "agent_welcome" }),
        reply({ agentSaved: true }),
        reply({ interrupted: true }),
        reply({ output: [] }),
        reply({ output: [{ type: "text", content: "  " }] }),
      ])
    ).toBe(false)
  })
})

describe("alreadyPays", () => {
  const free = { planTier: 0, subscriptionStatus: "free" } as const
  it("recognises every kind of payer", () => {
    expect(alreadyPays(free, { planKey: "free" })).toBe(false)
    expect(alreadyPays(free, { planKey: "" })).toBe(false)
    expect(alreadyPays(free, { planKey: "payg" })).toBe(true)
    expect(alreadyPays(free, { planKey: "plus" })).toBe(true)
    expect(alreadyPays({ ...free, planTier: 1 }, { planKey: "" })).toBe(true)
    expect(
      alreadyPays({ ...free, subscriptionStatus: "past_due" }, { planKey: "" })
    ).toBe(true)
    expect(
      alreadyPays({ ...free, stripeCustomerID: "cus_1" }, { planKey: "" })
    ).toBe(true)
  })
})

describe("cardAskStage", () => {
  it("asks for a card, then for auto top-up only when it saved that card", () => {
    expect(cardAskStage(config(), false)).toBe("card")
    const saved = config({ paymentMethodReady: true })
    expect(cardAskStage(saved, true)).toBe("auto")
    expect(cardAskStage(saved, false)).toBeNull()
  })

  it.each([
    "unavailable",
    "pending",
    "requires_action",
    "failed",
    "budget_exhausted",
    "payment_hold",
    "refill_migration_required",
  ] as const)("asks nothing while auto top-up is %s", (status) => {
    expect(cardAskStage(config({ status }), true)).toBeNull()
  })

  it("asks nothing where the $5 offer cannot be made", () => {
    const feeFree = config({
      minimumAmountCents: undefined,
      processingFeeCents: undefined,
      processingFeeAccepted: undefined,
    })
    expect(cardAskStage(feeFree, false)).toBeNull()
    expect(
      cardAskStage({ ...feeFree, paymentMethodReady: true }, true)
    ).toBeNull()
    expect(cardAskStage(config({ minimumAmountCents: 1000 }), false)).toBeNull()
  })

  it("asks nothing once auto top-up is on or charging", () => {
    expect(
      cardAskStage(
        config({ enabled: true, status: "ready", paymentMethodReady: true }),
        true
      )
    ).toBeNull()
    expect(cardAskStage(config({ pending: true }), true)).toBeNull()
  })
})

describe("the offered amounts", () => {
  it("start at $5 plus the processing fee, at most $20 a month", () => {
    expect(CARD_ASK_AUTO_TOP_UP).toEqual({
      amountCents: 500,
      thresholdCents: 500,
      monthlyBudgetCents: 2000,
    })
    // The stored default is $25; the fee is the one for the $5 offered.
    expect(cardAskFeeCents(config())).toBe(98)
    // The server's own number wins when it quotes this amount.
    expect(
      cardAskFeeCents(config({ amountCents: 500, processingFeeCents: 99 }))
    ).toBe(99)
  })

  it("know when the first charge is immediate (1B credit units is $1)", () => {
    expect(chargesNow(1_000_000_000)).toBe(true)
    expect(chargesNow(4_999_999_999)).toBe(true)
    expect(chargesNow(5_000_000_000)).toBe(false)
  })

  it("print as dollars, never rounding a balance up", () => {
    expect(centsAsDollars(2500)).toBe("$25")
    expect(centsAsDollars(2550)).toBe("$25.50")
    expect(balanceAsDollars(989_999_999)).toBe("$0.98")
    expect(balanceAsDollars(-1)).toBe("$0.00")
  })
})
