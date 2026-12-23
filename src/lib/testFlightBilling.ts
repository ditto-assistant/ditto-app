import {
  type BillingStoreEnvironment,
  isTestBillingEnvironment,
} from "@/lib/billingEnvironment"
import { planTierDisplayName } from "@/lib/planTierNames"

type TestFlightBillingAccount = {
  email?: string
  testBalance?: number
  testPlanTier?: number
  testSubscriptionStatus?: string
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
  const normalizedTierName = tierName?.trim()
  if ((tierNumber ?? 0) > 0) {
    return `${planTierDisplayName(tierNumber ?? 0, normalizedTierName)} - TestFlight`
  }
  if (normalizedTierName) return `${normalizedTierName} - TestFlight`
  return "TestFlight"
}
