import { beforeEach, describe, expect, it, vi } from "vitest"
import { useDraftCredits } from "./useDraftCredits"

const state = vi.hoisted(() => ({
  user: undefined as { balance: number } | undefined,
  plan: undefined as Record<string, unknown> | undefined,
  placeholder: false,
}))
vi.mock("@/hooks/useUser", () => ({ useUser: () => ({ data: state.user }) }))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    query: { data: state.plan, isPlaceholderData: state.placeholder },
  }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (query: { data: unknown }) => query.data,
}))

const active = { status: "active", payerScope: "personal" }

describe("useDraftCredits", () => {
  beforeEach(() => {
    state.user = { balance: 119_400_000 }
    state.plan = active
    state.placeholder = false
  })

  it("is the balance on a plan with no included credits, even below zero", () => {
    expect(useDraftCredits()()).toBe(119_400_000)
    state.user = { balance: -34_600_000 }
    expect(useDraftCredits()()).toBe(-34_600_000)
  })

  it("adds what is left of the plan's own credits", () => {
    state.plan = { ...active, flexibleAllowance: { remaining: 2_000_000_000 } }
    expect(useDraftCredits()()).toBe(2_119_400_000)
  })

  it("is unknown until both have loaded, and for plans a draft doesn't charge", () => {
    state.user = undefined
    expect(useDraftCredits()()).toBeUndefined()
    state.user = { balance: 1 }
    for (const plan of [
      undefined,
      { ...active, status: "legacy" },
      { ...active, payerScope: "company" },
      { ...active, weeklyLimit: { unlimitedActive: true } },
    ]) {
      state.plan = plan
      expect(useDraftCredits()()).toBeUndefined()
    }
    state.plan = active
    state.placeholder = true
    expect(useDraftCredits()()).toBeUndefined()
  })
})
