import { beforeEach, describe, expect, it, vi } from "vitest"
import { useCreditCost, useDollarCost, useEstimatedCost } from "./usePlanCost"

type Plan = { weeklyLimit?: { totalLimit: number } }

const state = vi.hoisted(() => ({
  flag: true,
  plans: {} as Record<string, unknown>,
}))
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => state.flag,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ companyID: "acme" }),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: (companyId?: () => string | undefined) => ({
    snapshot: () => state.plans[companyId?.() ?? "me"],
  }),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (key: string, params?: Record<string, unknown>) =>
    key.replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? "")),
}))

const weekly = (totalLimit: number): Plan => ({ weeklyLimit: { totalLimit } })

describe("costs without a weekly plan", () => {
  beforeEach(() => {
    state.flag = true
    state.plans = { acme: {}, me: {} }
  })

  it.each([
    // The run that prompted this: $0.0001.
    [10, "100K credits"],
    [15_340, "153.4M credits"],
    [100_000, "1B credits"],
    [0, "0 credits"],
  ])("shows %i millicents as the credits they took", (millicents, credits) => {
    expect(useCreditCost()(millicents)).toBe(credits)
  })

  it("keeps dollars where a card shows dollars", () => {
    expect(useDollarCost()(1_234)).toBe("$0.0123")
    expect(useDollarCost(2)(150_000)).toBe("$1.50")
    expect(useDollarCost()(Number.NaN)).toBe("$0.00")
    expect(useEstimatedCost()(0.0184)).toBe("~$0.018")
  })

  it("ignores a weekly limit while the feature is off", () => {
    state.flag = false
    state.plans.acme = weekly(2_000_000_000)
    expect(useCreditCost()(100_000)).toBe("1B credits")
  })
})

describe("costs on a weekly plan", () => {
  beforeEach(() => {
    state.flag = true
    state.plans = { acme: weekly(2_000_000_000), me: {} }
  })

  it("shows the share of a week, never credits or dollars", () => {
    for (const text of [
      useCreditCost()(100_000),
      useDollarCost()(100_000),
      useEstimatedCost()(1),
    ])
      expect(text).toBe("50% of a week's usage")
  })

  it("keeps a tiny cost apart from none", () => {
    const cost = useCreditCost()
    expect(cost(0)).toBe("0% of a week's usage")
    expect(cost(0.01)).not.toBe(cost(0))
    expect(cost(0.01)).not.toMatch(/credit|\$/)
    expect(useEstimatedCost()(0)).toBe("Free")
  })

  it("reads the person's own plan for work the Space doesn't pay", () => {
    expect(useCreditCost("personal")(100_000)).toBe("1B credits")
    state.plans = { acme: {}, me: weekly(4_000_000_000) }
    expect(useCreditCost("personal")(100_000)).toBe("25% of a week's usage")
  })
})
