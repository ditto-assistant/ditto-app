import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  BillingPlansSchema,
  BillingResourcesSchema,
} from "@/api/billingResources"
import { ResourceSubscriptionSchema } from "@/api/resourceSubscriptions"
import { AutoTopUpSchema } from "@/api/autoTopUp"
import { getErrorStatus } from "@/types/errors"
import { fetchWithDittoHeaders } from "../mockFetch"
import { fetchDittoAPI, simulatorUser } from "../mockFetchDittoAPI"
import {
  companyCredits,
  resetWorkspaceSimulatorState,
  workspace,
} from "./workspaceState"

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  resetWorkspaceSimulatorState()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})
afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe.each([
  "/api/v5/users/demo-user/billing/autotopup",
  "/api/v5/companies/demo-company/billing/autotopup",
])("simulator default-off auto-top-up %s", (path) => {
  it("returns the backend unavailable configuration through both request layers", async () => {
    const result = await fetchDittoAPI(path, AutoTopUpSchema)
    expect(result.err).toBeUndefined()
    expect(result.ok).toEqual({
      enabled: false,
      amountCents: 2500,
      thresholdCents: 500,
      monthlyBudgetCents: 0,
      monthlySpentCents: 0,
      monthlyReservedCents: 0,
      pending: false,
      status: "unavailable",
      paymentMethodReady: false,
    })
    const response = await fetchWithDittoHeaders(path)
    expect(response.status).toBe(200)
    expect(AutoTopUpSchema.parse(await response.json())).toEqual(result.ok)
  })

  it.each([
    {
      method: "PATCH" as const,
      suffix: "",
      body: {
        enabled: true,
        amountCents: 2500,
        thresholdCents: 500,
        monthlyBudgetCents: 5000,
      },
    },
    {
      method: "POST" as const,
      suffix: "/setup",
      body: { returnUrl: "https://app.heyditto.ai/settings/usage" },
    },
  ])(
    "rejects $method instead of faking payment setup or granting credits",
    async ({ method, suffix, body }) => {
      const personalBalance = simulatorUser.balance
      const creditsBefore = structuredClone(
        companyCredits(workspace.companies[0]!.id)
      )
      const result = await fetchDittoAPI(`${path}${suffix}`, z.unknown(), {
        method,
        body,
      })
      expect(result.ok).toBeUndefined()
      expect(getErrorStatus(result.err)).toBe(503)
      const response = await fetchWithDittoHeaders(`${path}${suffix}`, {
        method,
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(503)
      expect(await response.json()).not.toHaveProperty("url")
      expect(simulatorUser.balance).toBe(personalBalance)
      expect(companyCredits(workspace.companies[0]!.id)).toEqual(creditsBefore)
      const after = await fetchDittoAPI(path, AutoTopUpSchema)
      expect(after.ok?.enabled).toBe(false)
      expect(after.ok?.paymentMethodReady).toBe(false)
      expect(after.ok?.status).toBe("unavailable")
    }
  )
})

describe("resource billing simulator", () => {
  it("compares the approved catalog without activating grants", async () => {
    const result = await fetchDittoAPI(
      "/api/v5/billing/plans",
      BillingPlansSchema
    )
    expect(result.ok?.enabled).toBe(false)
    expect(result.ok?.plans.map((p) => p.planKey)).toEqual([
      "free",
      "solo",
      "pro",
      "business",
    ])
    expect(
      result.ok?.plans.map((plan) => [plan.planKey, plan.features.review])
    ).toEqual([
      ["free", false],
      ["solo", true],
      ["pro", true],
      ["business", true],
    ])
    expect(
      result.ok?.plans.find((plan) => plan.planKey === "solo")?.features
        .customDomains
    ).toBe(false)
  })
  it.each(["", "?companyId=demo-company"])(
    "returns no new resource grants for unavailable scope %s",
    async (query) => {
      const result = await fetchDittoAPI(
        `/api/v5/billing/resources${query}`,
        BillingResourcesSchema
      )
      expect(result.ok?.status).toBe("unavailable")
      expect(result.ok?.resources).toEqual([])
      expect(result.ok?.capacities).toEqual([])
    }
  )
  it.each(["users/demo-user", "companies/demo-company"])(
    "keeps subscription unavailable for %s",
    async (scope) => {
      const result = await fetchDittoAPI(
        `/api/v5/${scope}/billing/subscription`,
        ResourceSubscriptionSchema
      )
      expect(result.ok?.available).toBe(false)
      expect(result.ok?.testOnlyEconomics).toBe(false)
      expect(result.ok?.assignedMemberUIDs).toEqual([])
    }
  )
  it.each([
    ["PATCH", "/api/v5/billing/resources/settings"],
    ["PUT", "/api/v5/companies/demo-company/billing/subscription/seats/member"],
    ...["users/demo-user", "companies/demo-company"].flatMap((scope) =>
      [
        "subscription/checkout",
        "subscription/preview",
        "subscription/change",
        "credit-checkout",
        "funding/setup",
      ].map((action) => ["POST", `/api/v5/${scope}/billing/${action}`])
    ),
  ])("rejects %s %s without purchases or assignment", async (method, path) => {
    const before = simulatorUser.balance
    const response = await fetchWithDittoHeaders(path!, {
      method,
      body: JSON.stringify({
        amountCents: 2500,
        assigned: true,
        explicitConsent: true,
      }),
    })
    expect(response.status).toBe(503)
    expect(await response.json()).not.toHaveProperty("url")
    expect(simulatorUser.balance).toBe(before)
  })
})
