import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  BillingPlansSchema,
  BillingResourcesSchema,
} from "@/api/billingResources"
import {
  ResourceCheckoutPreviewSchema,
  ResourceSubscriptionSchema,
} from "@/api/resourceSubscriptions"
import { AutoTopUpSchema } from "@/api/autoTopUp"
import { NewsletterOfferSchema } from "@/api/newsletterOffer"
import { PaygSchema } from "@/api/payg"
import { getErrorStatus } from "@/types/errors"
import { fetchWithDittoHeaders } from "../mockFetch"
import { fetchDittoAPI, simulatorUser } from "../mockFetchDittoAPI"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import { resetSimulatorCardAskBilling } from "./billing"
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

it("never fabricates a paid PAYG deposit or escapes the simulator for Checkout", async () => {
  const result = await fetchDittoAPI(
    "/api/v5/users/demo-user/billing/payg",
    PaygSchema
  )
  expect(result.err).toBeUndefined()
  expect(result.ok).toMatchObject({
    activated: false,
    creditUnits: 0,
    available: false,
  })
  const response = await fetchWithDittoHeaders(
    "/api/v5/users/demo-user/billing/payg/checkout",
    {
      method: "POST",
      body: JSON.stringify({
        returnUrl: "https://app.heyditto.ai/settings/usage",
      }),
    }
  )
  expect(response.status).toBe(503)
})

it("keeps newsletter eligibility inert and denies redemption through both request layers", async () => {
  const offerPath = "/api/v5/users/demo-user/billing/newsletter-offer"
  const result = await fetchDittoAPI(offerPath, NewsletterOfferSchema)
  expect(result.ok).toEqual({
    available: false,
    eligible: false,
    claimed: false,
  })
  const read = await fetchWithDittoHeaders(offerPath)
  expect(read.status).toBe(200)
  expect(NewsletterOfferSchema.parse(await read.json())).toEqual(result.ok)
  const body = {
    planKey: "solo",
    explicitConsent: true,
    returnUrl: "https://app.heyditto.ai/settings/usage",
  }
  const before = simulatorUser.balance
  const denied = await fetchDittoAPI(offerPath, z.unknown(), {
    method: "POST",
    body,
  })
  expect(denied.ok).toBeUndefined()
  expect(getErrorStatus(denied.err)).toBe(503)
  const response = await fetchWithDittoHeaders(offerPath, {
    method: "POST",
    body: JSON.stringify(body),
  })
  expect(response.status).toBe(503)
  expect(await response.json()).not.toHaveProperty("url")
  expect(simulatorUser.balance).toBe(before)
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
  it.each(["users/demo-user", "companies/demo-company"])(
    "keeps selected checkout preflight unavailable without network or grants for %s",
    async (scope) => {
      const path = `/api/v5/${scope}/billing/subscription/checkout/preview`
      const before = simulatorUser.balance
      const companyBefore = structuredClone(
        companyCredits(workspace.companies[0]!.id)
      )
      const body = {
        planVersion: "2026_10_actual_usage_v5",
        planKey: "pro",
        paidSeats: 4,
        interval: "month",
        returnUrl: "https://app.heyditto.ai/settings/usage",
      }
      const result = await fetchDittoAPI(path, ResourceCheckoutPreviewSchema, {
        method: "POST",
        body,
      })
      expect(result.ok).toBeUndefined()
      expect(getErrorStatus(result.err)).toBe(503)
      const response = await fetchWithDittoHeaders(path, {
        method: "POST",
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(503)
      const error = await response.json()
      expect(error).not.toHaveProperty("ready")
      expect(error).not.toHaveProperty("url")
      expect(simulatorUser.balance).toBe(before)
      expect(companyCredits(workspace.companies[0]!.id)).toEqual(companyBefore)
    }
  )
  it("compares the approved catalog without activating grants", async () => {
    const result = await fetchDittoAPI(
      "/api/v5/billing/plans",
      BillingPlansSchema
    )
    expect(result.ok?.enabled).toBe(false)
    expect(result.ok?.plans.map((p) => p.planKey)).toEqual([
      "free",
      "payg",
      "solo",
      "pro",
    ])
    expect(
      result.ok?.plans.map((plan) => [plan.planKey, plan.features.review])
    ).toEqual([
      ["free", true],
      ["payg", true],
      ["solo", true],
      ["pro", true],
    ])
    expect(
      result.ok?.plans.map((plan) => [
        plan.planKey,
        plan.features.parallelReviews,
      ])
    ).toEqual([
      ["free", false],
      ["payg", true],
      ["solo", true],
      ["pro", true],
    ])
    expect(
      result.ok?.plans.find((plan) => plan.planKey === "solo")?.features
        .customDomains
    ).toBe(false)
    expect(result.ok?.planVersion).toBe("2026_10_actual_usage_v5")
    expect(result.ok?.plans.map((plan) => plan.name)).toEqual([
      "Free",
      "Flex",
      "Plus",
      "Pro",
    ])
    // Saved and active workflows are unlimited (-1) on every plan.
    for (const plan of result.ok?.plans ?? []) {
      expect(
        plan.resources.some((resource) =>
          ["memory_read", "memory_save"].includes(resource.resource)
        )
      ).toBe(false)
      expect(
        plan.capacities.find(
          (capacity) => capacity.resource === "saved_workflow"
        )?.limit
      ).toBe(-1)
      expect(
        plan.capacities.find(
          (capacity) => capacity.resource === "active_workflow"
        )?.limit
      ).toBe(-1)
    }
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
      expect(result.ok?.price).toEqual({
        available: false,
        amountCents: 0,
        currency: "",
        interval: "",
      })
    }
  )
  it.each([
    ["POST", "/api/v5/campaign-rewards/preview"],
    ["POST", "/api/v5/campaign-rewards/redeem"],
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

describe("card ask (?scenario=new-user&cardAsk)", () => {
  const path = "/api/v5/users/demo-user/billing/autotopup"
  const enable = JSON.stringify({
    enabled: true,
    amountCents: 500,
    thresholdCents: 500,
    monthlyBudgetCents: 2000,
    acceptProcessingFee: true,
  })
  beforeEach(() => {
    window.history.replaceState({}, "", "/?scenario=new-user&cardAsk")
    resetSimulatorScenarioCache()
    resetSimulatorCardAskBilling()
  })
  afterEach(() => {
    window.history.replaceState({}, "", "/")
    window.sessionStorage.clear()
    resetSimulatorScenarioCache()
    resetSimulatorCardAskBilling()
  })

  it("keeps its answers readable after an invalid amount", async () => {
    const response = await fetchWithDittoHeaders(path, {
      method: "PATCH",
      body: JSON.stringify({ amountCents: -1, thresholdCents: 1.5 }),
    })
    expect(AutoTopUpSchema.parse(await response.json())).toMatchObject({
      amountCents: 2500,
      thresholdCents: 500,
    })
  })

  it("saves a card without enabling charges, then enables on request", async () => {
    const early = await fetchWithDittoHeaders(path, {
      method: "PATCH",
      body: enable,
    })
    expect(early.status).toBe(400)

    const setup = await fetchWithDittoHeaders(`${path}/setup`, {
      method: "POST",
      body: JSON.stringify({ returnUrl: "https://app.heyditto.ai/chat" }),
    })
    expect(setup.status).toBe(200)
    expect((await fetchDittoAPI(path, AutoTopUpSchema)).ok).toMatchObject({
      paymentMethodReady: true,
      enabled: false,
      status: "disabled",
    })

    // $5 refills exist only with the processing fee agreed to.
    const feeless = await fetchWithDittoHeaders(path, {
      method: "PATCH",
      body: JSON.stringify({
        enabled: true,
        amountCents: 500,
        thresholdCents: 500,
        monthlyBudgetCents: 2000,
      }),
    })
    expect(feeless.status).toBe(400)

    const enabled = await fetchWithDittoHeaders(path, {
      method: "PATCH",
      body: enable,
    })
    expect(AutoTopUpSchema.parse(await enabled.json())).toMatchObject({
      enabled: true,
      status: "ready",
      monthlySpentCents: 0,
      amountCents: 500,
      processingFeeCents: 98,
      processingFeeAccepted: true,
    })
  })
})
