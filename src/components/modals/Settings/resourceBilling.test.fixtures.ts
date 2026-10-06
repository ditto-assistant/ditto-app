import {
  type BillingPlan,
  type BillingPlans,
  BillingPlansSchema,
  type BillingResources,
} from "@/api/billingResources"
import catalog from "@/simulator/routes/billingCatalog.json"
import type { ResourceSubscription } from "@/api/resourceSubscriptions"

export function billingPlan(planKey = "solo"): BillingPlan {
  const business = planKey === "business"
  const pro = planKey === "pro"
  const free = planKey === "free"
  return {
    planKey,
    planVersion: "2026_10_resource_buckets_v3",
    name: `Ditto ${planKey[0]!.toUpperCase()}${planKey.slice(1)}`,
    monthlyAmountCents: free ? 0 : business ? 2500 : pro ? 10000 : 2000,
    payerScope: business ? "company" : "personal",
    perSeat: business,
    minimumSeats: 1,
    traceRetentionDays: free ? 7 : pro || business ? 90 : 30,
    resources: [
      {
        resource: "inference",
        quantityUnit: "credit_unit",
        included: free ? 100_000_000 : pro ? 20_000_000_000 : 5_000_000_000,
        creditUnitsPerQuantity: 1,
        rateQuantity: 1,
      },
      {
        resource: "memory_save",
        quantityUnit: "standard_unit",
        included: free ? 100 : pro ? 20000 : 2000,
        creditUnitsPerQuantity: 5_000_000,
        rateQuantity: 1,
      },
      {
        resource: "voice",
        quantityUnit: "active_second",
        included: free ? 120 : pro ? 9000 : 1800,
        creditUnitsPerQuantity: 100_000_000,
        rateQuantity: 60,
      },
    ],
    capacities: [
      {
        resource: "managed_object_bytes",
        limit: (free ? 1 : pro ? 250 : 50) * 1_000_000_000,
        perSeat: business,
      },
      {
        resource: "indexed_memories",
        limit: free ? 5000 : pro ? 500000 : 50000,
        perSeat: business,
      },
      {
        resource: "space",
        limit: free ? 1 : pro || business ? 10 : 3,
        perSeat: false,
      },
      {
        resource: "published_site",
        limit: free ? 0 : business ? 5 : pro ? 10 : 1,
        perSeat: false,
      },
    ],
    features: {
      review: !free,
      customDomains: pro || business,
      remoteControl: !free,
    },
  }
}
export const plansFixture = (): BillingPlans => ({
  enabled: true,
  creditUnitsPerUSD: 1_000_000_000,
  plans: [
    billingPlan("free"),
    billingPlan(),
    billingPlan("pro"),
    billingPlan("business"),
  ],
})
export function flexiblePlansFixture(): BillingPlans {
  return {
    ...plansFixture(),
    billingModel: "flexible_credits",
    planVersion: "2026_10_flexible_credits_v4",
    plans: plansFixture().plans.map((plan) => ({
      ...plan,
      billingModel: "flexible_credits",
      planVersion: "2026_10_flexible_credits_v4",
      payerScope: "personal",
      monthlyAmountCents:
        plan.planKey === "solo"
          ? 1900
          : plan.planKey === "pro"
            ? 9700
            : plan.monthlyAmountCents,
      includedSeats: plan.planKey === "pro" ? 4 : 1,
      minimumSeats: plan.planKey === "pro" ? 4 : 1,
      additionalSeatAmountCents: plan.planKey === "pro" ? 2500 : 0,
      additionalSeatCreditUnits: plan.planKey === "pro" ? 10000000000 : 0,
      resources: plan.resources.map((resource) => ({
        ...resource,
        included:
          resource.resource === "inference"
            ? plan.planKey === "pro"
              ? 60000000000
              : plan.planKey === "free"
                ? 100000000
                : 10000000000
            : 0,
      })),
      features: {
        ...plan.features,
        manualModels: plan.planKey === "pro" || plan.planKey === "business",
        paidChatConnections: plan.planKey !== "free",
      },
    })),
  }
}
export function paygPlansFixture(): BillingPlans {
  return BillingPlansSchema.parse({ ...catalog, enabled: true })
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
