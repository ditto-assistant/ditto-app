import { describe, expect, it } from "vitest"
import {
  allowanceQuantity,
  billedSeatQuantity,
  capacityQuantity,
  hasBillingFeature,
} from "@/api/billingResources"
import { ResourceSubscriptionSchema } from "@/api/resourceSubscriptions"
import {
  billingPlan,
  resourcesFixture,
  subscriptionFixture,
} from "./resourceBilling.test.fixtures"

describe("resource billing display invariants", () => {
  it("shows voice minutes while preserving seconds-based billing", () => {
    expect(allowanceQuantity(billingPlan().resources[2]!, 1_000_000_000)).toBe(
      30
    )
    expect(billingPlan().resources[2]!.rateQuantity).toBe(60)
  })
  it("shows Pro's 10x memory and 5x storage with 4x inference", () => {
    const solo = billingPlan(),
      pro = billingPlan("pro")
    expect(pro.resources[1]!.included / solo.resources[1]!.included).toBe(10)
    expect(pro.capacities[1]!.limit / solo.capacities[1]!.limit).toBe(10)
    expect(pro.capacities[0]!.limit / solo.capacities[0]!.limit).toBe(5)
    expect(pro.resources[0]!.included / solo.resources[0]!.included).toBe(4)
    expect(
      capacityQuantity("managed_object_bytes", pro.capacities[0]!.limit)
    ).toBe(250)
  })
  it("honors authoritative grandfathered permission without inferring from numeric tiers", () => {
    expect(
      hasBillingFeature(
        resourcesFixture({
          status: "legacy",
          features: { review: true, customDomains: true, remoteControl: true },
        }),
        "review"
      )
    ).toBe(true)
    expect(
      hasBillingFeature(
        resourcesFixture({
          status: "unavailable",
          features: { review: true, customDomains: true, remoteControl: true },
        }),
        "review"
      )
    ).toBe(false)
    for (const status of ["unfunded", "payment_required"] as const)
      expect(
        hasBillingFeature(
          resourcesFixture({
            status,
            features: {
              review: true,
              customDomains: true,
              remoteControl: true,
            },
          }),
          "review"
        )
      ).toBe(false)
    expect(hasBillingFeature(resourcesFixture(), "review")).toBe(true)
    expect(
      hasBillingFeature(
        resourcesFixture({ features: billingPlan("free").features }),
        "review"
      )
    ).toBe(false)
    expect(hasBillingFeature(undefined, "review")).toBe(false)
  })
  it("defaults the server test subscription flag to false and rejects a non-boolean flag", () => {
    const { testOnlyEconomics: _testOnlyEconomics, ...oldResponse } =
      subscriptionFixture()
    expect(
      ResourceSubscriptionSchema.parse(oldResponse).testOnlyEconomics
    ).toBe(false)
    expect(
      ResourceSubscriptionSchema.parse(
        subscriptionFixture({ testOnlyEconomics: true })
      ).testOnlyEconomics
    ).toBe(true)
    expect(
      ResourceSubscriptionSchema.safeParse({
        ...oldResponse,
        testOnlyEconomics: "true",
      }).success
    ).toBe(false)
  })
  it("requires an exact positive integer seat count without silently rounding or imposing a seat cap", () => {
    expect(billedSeatQuantity("100000")).toBe(100000)
    for (const value of ["", "0", "-1", "1.5", "1e3", "2members"])
      expect(billedSeatQuantity(value)).toBeNull()
  })
})
