import {
  type BillingPlan,
  type BillingPlans,
  BillingPlansSchema,
  type BillingResources,
} from "@/api/billingResources"
import catalog from "@/simulator/routes/billingCatalog.json"
import type { ResourceSubscription } from "@/api/resourceSubscriptions"

/** The approved v5 catalog (Free, Flex, Plus, Pro), the only one the app sells. */
export function plansFixture(): BillingPlans {
  return BillingPlansSchema.parse({ ...catalog, enabled: true })
}
export function billingPlan(planKey = "solo"): BillingPlan {
  const plan = plansFixture().plans.find((plan) => plan.planKey === planKey)
  if (!plan) throw new Error(`No ${planKey} plan in the v5 catalog`)
  return plan
}

export function resourcesFixture(
  overrides: Partial<BillingResources> = {}
): BillingResources {
  const plan = billingPlan()
  return {
    enabled: true,
    status: "active",
    creditUnitsPerUSD: 1_000_000_000,
    payerScope: "personal",
    payerId: "me",
    planVersion: plan.planVersion,
    planKey: plan.planKey,
    planName: plan.name,
    paidSeats: 1,
    periodStart: "2026-10-01T00:00:00Z",
    periodEnd: "2026-11-01T00:00:00Z",
    resources: plan.resources
      .filter((resource) => resource.resource === "inference")
      .map((resource) => ({
        ...resource,
        used: 100,
        reserved: 10,
        remaining: Math.max(0, resource.included - 110),
      })),
    capacities: plan.capacities.map(({ resource, limit }) => ({
      resource,
      limit,
      used: 1,
      reserved: 0,
    })),
    wallet: {
      balance: 25_000_000_000,
      reserved: 5_000_000_000,
      available: 20_000_000_000,
      debt: 0,
      overageEnabled: false,
      spendingBudgetCreditUnits: 0,
    },
    features: plan.features,
    ...overrides,
  }
}
export function subscriptionFixture(
  overrides: Partial<ResourceSubscription> = {}
): ResourceSubscription {
  return {
    available: true,
    testOnlyEconomics: false,
    planVersion: "legacy_v1",
    planKey: "legacy_flex",
    legacy: true,
    status: "active",
    paidSeats: 1,
    assignedSeats: 0,
    assignedMemberUIDs: [],
    periodStart: "2026-10-01T00:00:00Z",
    periodEnd: "2026-11-01T00:00:00Z",
    price: { amountCents: 500, currency: "usd", interval: "month" },
    pendingChange: null,
    ...overrides,
  }
}
