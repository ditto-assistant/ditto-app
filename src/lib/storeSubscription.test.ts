import { describe, expect, it } from "vitest"
import { resolveStoreSubscription } from "@/lib/storeSubscription"

type Profile = NonNullable<Parameters<typeof resolveStoreSubscription>[0]>
type Plan = NonNullable<Parameters<typeof resolveStoreSubscription>[1]>

const profile = (overrides: Partial<Profile> = {}): Profile => ({
  billingProvider: "none",
  subscriptionStatus: "free",
  cancelAtPeriodEnd: false,
  planTier: 0,
  ...overrides,
})
const store = profile({
  billingProvider: "revenuecat",
  subscriptionStatus: "active",
})
const plan = (status: string, nativeStore?: Plan["nativeStore"]): Plan => ({
  status,
  nativeStore,
})

describe("resolveStoreSubscription", () => {
  it.each([
    ["App Store plan", store, plan("native", "apple"), "apple"],
    ["Google Play plan", store, plan("native", "google_play"), "google_play"],
    [
      "plan known, profile missing",
      undefined,
      plan("native", "apple"),
      "apple",
    ],
    ["store not named", store, plan("native"), undefined],
    ["profile known, plan missing", store, undefined, undefined],
    ["next to a web plan", store, plan("active"), undefined],
    [
      "numbered legacy tier",
      { ...store, planTier: 2 },
      plan("native_legacy"),
      "apple",
    ],
  ])("finds a store subscription: %s", (_name, user, current, name) => {
    expect(resolveStoreSubscription(user, current)).toEqual({
      kind: "store",
      name,
    })
  })

  it.each([
    ["nothing answered", undefined, undefined],
    ["only the profile answered", profile(), undefined],
    ["only the plan answered", undefined, plan("none")],
    ["a plan state this version doesn't know", profile(), plan("new-state")],
    [
      "a store plan already set to end",
      { ...store, cancelAtPeriodEnd: true },
      plan("native", "apple"),
    ],
  ])("is unsure: %s", (_name, user, current) => {
    expect(resolveStoreSubscription(user, current)).toEqual({ kind: "unsure" })
  })

  // Its own store subscription may be missing from both answers.
  it.each([
    [
      "older web plan",
      profile({ billingProvider: "stripe", subscriptionStatus: "active" }),
      undefined,
    ],
    ["newer web plan", profile({ billingProvider: "stripe" }), plan("active")],
  ])("is unsure beside a web plan: %s", (_name, user, current) => {
    expect(resolveStoreSubscription(user, current)).toEqual({
      kind: "unsure",
      besideWebPlan: true,
    })
  })

  it.each([
    ["never subscribed", profile()],
    [
      "store subscription ended",
      profile({
        billingProvider: "revenuecat",
        subscriptionStatus: "canceled",
      }),
    ],
  ])("is sure there is none: %s", (_name, user) => {
    expect(resolveStoreSubscription(user, plan("none"))).toEqual({
      kind: "none",
    })
  })
})
