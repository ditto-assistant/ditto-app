import type { QueryClient } from "@tanstack/solid-query"

const ACCOUNT_BILLING_KEYS = new Set([
  "billingResources",
  "resourceSubscription",
  "paygBilling",
  "autoTopUp",
  "orgSpendControls",
  "companyCredits",
  "companyUsage",
  "companies",
  "balance",
  "user",
])

/** Refresh only this actor's billing facts; unrelated caches and other actors stay intact. */
export function invalidateBillingQueries(
  client: QueryClient,
  uid: string,
  companyIds: readonly string[] = []
) {
  return client.invalidateQueries({
    predicate: ({ queryKey }) =>
      queryKey[0] === "resourceBillingPlans" ||
      (ACCOUNT_BILLING_KEYS.has(String(queryKey[0])) &&
        queryKey.includes(uid)) ||
      ((queryKey[0] === "companyCredits" || queryKey[0] === "companyUsage") &&
        queryKey.length <= (queryKey[0] === "companyUsage" ? 3 : 2) &&
        typeof queryKey[1] === "string" &&
        companyIds.includes(queryKey[1])),
  })
}
