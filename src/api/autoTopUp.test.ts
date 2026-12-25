import { AutoTopUpSchema } from "./autoTopUp"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  autoTopUpDollarsToCents,
  autoTopUpTerms,
  autoTopUpURL,
  getAutoTopUp,
  setupAutoTopUp,
  updateAutoTopUp,
  validAutoTopUpLimits,
} from "./autoTopUp"

const fetchAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetchAPI }))

describe("auto-top-up requests", () => {
  beforeEach(() => {
    fetchAPI.mockReset()
  })
  it("uses the authenticated personal scope and an encoded company scope", () => {
    const personal = autoTopUpURL()
    expect(typeof personal).toBe("function")
    expect(typeof personal === "function" && personal("user/a")).toBe(
      "/api/v5/users/user%2Fa/billing/autotopup"
    )
    expect(autoTopUpURL("org/a")).toBe(
      "/api/v5/companies/org%2Fa/billing/autotopup"
    )
  })
  it("only patches explicit configuration, including a disable without replacement limits", async () => {
    await updateAutoTopUp({ enabled: false }, "org-1")
    expect(fetchAPI).toHaveBeenCalledWith(
      "/api/v5/companies/org-1/billing/autotopup",
      expect.anything(),
      { method: "PATCH", body: { enabled: false } }
    )
  })
  it("starts reusable payment setup without opting into charges", async () => {
    await setupAutoTopUp("org-1")
    expect(fetchAPI).toHaveBeenCalledWith(
      "/api/v5/companies/org-1/billing/autotopup/setup",
      expect.anything(),
      {
        method: "POST",
        body: { returnUrl: `${window.location.origin}/settings/usage` },
      }
    )
    expect(fetchAPI).toHaveBeenCalledTimes(1)
  })
  it("routes staging desktop billing return URLs to the staging web app", async () => {
    const originalLocation = window.location
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      releaseChannel: "staging",
    }
    try {
      await setupAutoTopUp("org-1")
      expect(fetchAPI).toHaveBeenCalledWith(
        "/api/v5/companies/org-1/billing/autotopup/setup",
        expect.anything(),
        {
          method: "POST",
          body: {
            returnUrl: "https://staging-app.heyditto.ai/settings/usage",
          },
        }
      )
    } finally {
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
      vi.unstubAllGlobals()
    }
  })
  it("gets configuration without granting credits or changing it", async () => {
    await getAutoTopUp("org-1")
    expect(fetchAPI).toHaveBeenCalledWith(
      "/api/v5/companies/org-1/billing/autotopup",
      expect.anything()
    )
  })
})

describe("auto-top-up dollar validation", () => {
  it("converts decimal inputs to exact integer cents", () => {
    expect(autoTopUpDollarsToCents(" 25.01 ")).toBe(2501)
    expect(autoTopUpDollarsToCents("0.05")).toBe(5)
    expect(autoTopUpDollarsToCents("25")).toBe(2500)
  })
  it.each([
    "",
    " ",
    "-5",
    "25foo",
    "1e3",
    "NaN",
    "25.001",
    "Infinity",
    "9007199254740992",
  ])("rejects invalid financial input %s", (value) => {
    expect(autoTopUpDollarsToCents(value)).toBeNull()
  })
  it("requires an explicit budget sufficient for one refill and bounds each field", () => {
    expect(validAutoTopUpLimits(2500, 500, 5000)).toBe(true)
    expect(validAutoTopUpLimits(2500, 500, null)).toBe(false)
    expect(validAutoTopUpLimits(2500, 500, 2499)).toBe(false)
    expect(validAutoTopUpLimits(2500, 2501, 5000)).toBe(false)
    expect(validAutoTopUpLimits(2499, 0, 5000)).toBe(false)
    expect(validAutoTopUpLimits(100_001, 0, 1_000_000)).toBe(false)
    expect(validAutoTopUpLimits(2500, 0, 1_000_001)).toBe(false)
  })
})

describe("auto-top-up terms", () => {
  const legacy = {
    enabled: true,
    amountCents: 2500,
    thresholdCents: 500,
    monthlyBudgetCents: 10000,
    monthlySpentCents: 0,
    monthlyReservedCents: 0,
    pending: false,
    paymentMethodReady: true,
    status: "ready" as const,
  }
  const reported = {
    ...legacy,
    minimumAmountCents: 500,
    processingFeeCents: 158,
    processingFeeAccepted: false,
  }
  const feeFree = { minimumCents: 2500, feeCents: 0, acceptFee: false }
  it("parses responses with and without the fee fields", () => {
    expect(AutoTopUpSchema.parse(legacy)).toEqual(legacy)
    expect(AutoTopUpSchema.parse(reported)).toEqual(reported)
  })
  it("stays fee-free on older servers and for unchanged fee-free refills", () => {
    expect(autoTopUpTerms(undefined, 500)).toEqual(feeFree)
    expect(autoTopUpTerms(legacy, 500)).toEqual(feeFree)
    expect(autoTopUpTerms(reported, 2500)).toEqual(feeFree)
  })
  it("adds the fee to a new amount, to turning refills on, and to accepted terms", () => {
    const fee = (feeCents: number) => ({
      minimumCents: 500,
      feeCents,
      acceptFee: true,
    })
    expect(autoTopUpTerms(reported, 500)).toEqual(fee(98))
    expect(autoTopUpTerms({ ...reported, enabled: false }, 2500)).toEqual(
      fee(158)
    )
    expect(
      autoTopUpTerms({ ...reported, processingFeeAccepted: true }, 2500)
    ).toEqual(fee(158))
    expect(autoTopUpTerms(reported, 550)).toEqual(fee(0))
  })
  it("counts the fee against the monthly cap", () => {
    const terms = autoTopUpTerms(reported, 500)
    expect(validAutoTopUpLimits(500, 200, 597, terms)).toBe(false)
    expect(validAutoTopUpLimits(500, 200, 598, terms)).toBe(true)
    expect(validAutoTopUpLimits(500, 200, 10000)).toBe(false)
  })
})

describe("auto-top-up statuses the backend returns", () => {
  const base = {
    enabled: false,
    amountCents: 2500,
    thresholdCents: 500,
    monthlyBudgetCents: 10000,
    monthlySpentCents: 0,
    monthlyReservedCents: 0,
    pending: false,
    paymentMethodReady: true,
  }
  it("parses payment_hold and refill_migration_required", () => {
    for (const status of ["payment_hold", "refill_migration_required"]) {
      expect(AutoTopUpSchema.parse({ ...base, status }).status).toBe(status)
    }
  })
  it("reads an unknown future status as unavailable instead of throwing", () => {
    expect(
      AutoTopUpSchema.parse({ ...base, status: "something_new" }).status
    ).toBe("unavailable")
  })
})
