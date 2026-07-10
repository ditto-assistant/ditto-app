import {
  type BillingStoreEnvironment,
  isTestBillingEnvironment,
} from "@/lib/billingEnvironment"

type TestFlightBillingAccount = {
  email?: string
  testBalance?: number
  testPlanTier?: number
  testSubscriptionStatus?: string
}

const DITTO_TIER_NAMES_BY_PLAN_TIER: Record<number, string> = {
  1: "Spark Ditto",
  2: "Strong Ditto",
  3: "Hero Ditto",
}

function hasVisibleTestFlightSubscriptionState(
  account: TestFlightBillingAccount | null | undefined
) {
  const status = account?.testSubscriptionStatus ?? "none"
  return (
    status === "active" ||
    status === "trialing" ||
    (account?.testPlanTier ?? 0) > 0
  )
}

export function canShowTestFlightBillingFields(
  account: TestFlightBillingAccount | null | undefined,
  environment: BillingStoreEnvironment | null | undefined
) {
  return (
    isTestBillingEnvironment(environment) &&
    hasVisibleTestFlightSubscriptionState(account)
  )
}

export function hasVisibleTestFlightBalance(
  account: TestFlightBillingAccount | null | undefined,
  environment: BillingStoreEnvironment | null | undefined
) {
  return (
    isTestBillingEnvironment(environment) && (account?.testBalance ?? 0) > 0
  )
}

export function hasActiveTestFlightSubscription(
  account: TestFlightBillingAccount | null | undefined,
  environment: BillingStoreEnvironment | null | undefined
) {
  if (!isTestBillingEnvironment(environment)) return false

  const status = account?.testSubscriptionStatus ?? "none"
  return (
    status === "active" ||
    status === "trialing" ||
    (account?.testPlanTier ?? 0) > 0
  )
}

export function testFlightPlanTierNumber(
  account: TestFlightBillingAccount | null | undefined,
  fallbackTierNumber?: number | null
) {
  const accountTierNumber = account?.testPlanTier ?? 0
  if (accountTierNumber > 0) return accountTierNumber

  const revenueCatTierNumber = fallbackTierNumber ?? 0
  if (revenueCatTierNumber > 0) return revenueCatTierNumber
}

export function formatTestFlightSubscriptionStatus(
  tierName: string | null | undefined,
  tierNumber: number | null | undefined
) {
  const dittoTierName = DITTO_TIER_NAMES_BY_PLAN_TIER[tierNumber ?? 0]
  if (dittoTierName) return `${dittoTierName} - TestFlight`

  const normalizedTierName = tierName?.trim()
  if (normalizedTierName) return `${normalizedTierName} - TestFlight`
  if ((tierNumber ?? 0) > 0) return `Tier ${tierNumber} - TestFlight`
  return "TestFlight"
}
