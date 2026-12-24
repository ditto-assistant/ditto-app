import type { QueryClient } from "@tanstack/solid-query"

const ACCOUNT_BILLING_KEYS = new Set([
  "billingResources",
  "billingUsageForecast",
  "resourceSubscription",
  "paygBilling",
  "autoTopUp",
  "orgSpendControls",
  "companies",
  "balance",
  "user",
])

// Org ledgers are keyed by org first, then (useDittoQuery) the viewer's uid.
// Base key lengths exclude that appended uid.
const COMPANY_BILLING_KEY_LENGTH: Record<string, number> = {
  companyCredits: 2,
  companyUsage: 3,
}

/** Refresh only this actor's billing facts; unrelated caches and other actors stay intact. */
export function invalidateBillingQueries(
  client: QueryClient,
  uid: string,
  companyIds: readonly string[] = [],
  options?: { exclude?: readonly string[] }
) {
  const excluded = options?.exclude ? new Set(options.exclude) : undefined
  return client.invalidateQueries({
    predicate: ({ queryKey }) => {
      const root = String(queryKey[0])
      if (excluded?.has(root)) return false
      return (
        root === "resourceBillingPlans" ||
        (ACCOUNT_BILLING_KEYS.has(root) && queryKey.includes(uid)) ||
        companyBillingKeyFor(queryKey, uid, companyIds)
      )
    },
  })
}

/** An org ledger is refreshed only for an explicitly affected org. */
function companyBillingKeyFor(
  queryKey: readonly unknown[],
  uid: string,
  companyIds: readonly string[]
) {
  const base = COMPANY_BILLING_KEY_LENGTH[String(queryKey[0])]
  return (
    base !== undefined &&
    typeof queryKey[1] === "string" &&
    companyIds.includes(queryKey[1]) &&
    (queryKey.length === base ||
      (queryKey.length === base + 1 && queryKey[base] === uid))
  )
}
