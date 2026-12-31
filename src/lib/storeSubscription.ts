import type { User } from "@/api/getUser"
import type { ResourceSubscription } from "@/api/resourceSubscriptions"

export type SubscriptionStore = "apple" | "google_play"

/**
 * What the app knows about a subscription that only its store can cancel.
 * - `store`: there is one. `store.name` is missing when it isn't known which.
 * - `unsure`: there could be one, so say so carefully. `besideWebPlan` when the
 *   plan the app does know is paid on the web and ends with the account.
 * - `none`: there is none.
 */
export type StoreSubscription =
  | { kind: "store"; name?: SubscriptionStore }
  | { kind: "unsure"; besideWebPlan?: boolean }
  | { kind: "none" }

type Profile = Pick<
  User,
  "billingProvider" | "subscriptionStatus" | "cancelAtPeriodEnd" | "planTier"
>
type Plan = Pick<ResourceSubscription, "status" | "nativeStore">

const ENDED_STATUSES: readonly string[] = [
  "free",
  "canceled",
  "incomplete_expired",
]

/** How the server reports a plan that is billed on the web. */
const WEB_PLAN_STATUSES: readonly string[] = [
  "active",
  "trialing",
  "past_due",
  "unpaid",
]

/**
 * Reads it from the profile and the plan. Leave out an answer that hasn't
 * arrived or that failed: without both answers there is never a "none".
 */
export function resolveStoreSubscription(
  profile: Profile | undefined,
  plan: Plan | undefined
): StoreSubscription {
  const live = !!profile && !ENDED_STATUSES.includes(profile.subscriptionStatus)
  const managedByStore =
    plan?.status === "native" ||
    plan?.status === "native_legacy" ||
    (live && profile.billingProvider === "revenuecat")
  if (managedByStore) {
    // Already set to end, but it can be turned on again in the store.
    if (profile?.cancelAtPeriodEnd) return { kind: "unsure" }
    if (plan?.nativeStore) return { kind: "store", name: plan.nativeStore }
    // The numbered legacy tiers were only ever sold in the App Store.
    if (plan?.status === "native_legacy" && (profile?.planTier ?? 0) > 0)
      return { kind: "store", name: "apple" }
    return { kind: "store" }
  }
  // Any other plan can sit beside a store subscription that neither answer
  // reports, so only an account without a plan is sure to have none.
  if (profile && !live && plan?.status === "none") return { kind: "none" }
  // The newer web plans show only in the plan, never in the profile.
  const besideWebPlan =
    (live && profile.billingProvider === "stripe") ||
    (!!plan && WEB_PLAN_STATUSES.includes(plan.status))
  return besideWebPlan ? { kind: "unsure", besideWebPlan } : { kind: "unsure" }
}
