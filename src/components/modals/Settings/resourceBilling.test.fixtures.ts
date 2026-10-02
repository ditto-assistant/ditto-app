import type {
  BillingPlan,
  BillingPlans,
  BillingResources,
} from "@/api/billingResources"
import type { ResourceSubscription } from "@/api/resourceSubscriptions"

export function billingPlan(planKey = "solo"): BillingPlan {
  const business = planKey === "business"
  const pro = planKey === "pro"
  return {
    planKey,
    planVersion: "2026_10_resource_buckets_v3",
    name: `Ditto ${planKey[0]!.toUpperCase()}${planKey.slice(1)}`,
    monthlyAmountCents: business ? 2500 : pro ? 10000 : 2000,
    payerScope: business ? "company" : "personal",
    perSeat: business,
    minimumSeats: 1,
    traceRetentionDays: pro || business ? 90 : 30,
    resources: [
      {
        resource: "inference",
        quantityUnit: "credit_unit",
        included: pro ? 20_000_000_000 : 5_000_000_000,
        creditUnitsPerQuantity: 1,
        rateQuantity: 1,
      },
      {
        resource: "memory_save",
        quantityUnit: "standard_unit",
        included: pro ? 20000 : 2000,
        creditUnitsPerQuantity: 5_000_000,
        rateQuantity: 1,
      },
      {
        resource: "voice",
        quantityUnit: "active_second",
        included: pro ? 9000 : 1800,
        creditUnitsPerQuantity: 100_000_000,
        rateQuantity: 60,
      },
    ],
    capacities: [
      {
        resource: "managed_object_bytes",
        limit: (pro ? 250 : 50) * 1_000_000_000,
        perSeat: business,
      },
      {
        resource: "indexed_memories",
        limit: pro ? 500000 : 50000,
        perSeat: business,
      },
      { resource: "space", limit: pro || business ? 10 : 3, perSeat: false },
      {
        resource: "published_site",
        limit: business ? 5 : pro ? 10 : 1,
        perSeat: false,
      },
    ],
    features: {
      review: pro || business,
      customDomains: pro || business,
      remoteControl: true,
    },
  }
}
export const plansFixture = (): BillingPlans => ({
  enabled: true,
  creditUnitsPerUSD: 1_000_000_000,
  plans: [billingPlan(), billingPlan("pro"), billingPlan("business")],
})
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
    resources: plan.resources.map((resource) => ({
      ...resource,
      used: 100,
      reserved: 10,
      remaining: Math.max(0, resource.included - 110),
    })),
    capacities: plan.capacities.map((capacity) => ({
      ...capacity,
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
