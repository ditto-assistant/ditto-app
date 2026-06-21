type TestFlightBillingAccount = {
  email?: string
  testBalance?: number
  testPlanTier?: number
  testSubscriptionStatus?: string
}

const TESTFLIGHT_BILLING_EMAIL_ALLOWLIST = new Set([
  "nicktakashi314159@gmail.com",
])

const DITTO_TIER_NAMES_BY_PLAN_TIER: Record<number, string> = {
  1: "Spark Ditto",
  2: "Strong Ditto",
  3: "Hero Ditto",
}

const DITTO_PLAN_TIER_BY_EXACT_TEST_BALANCE = new Map<number, number>([
  [5_000_000_000, 1],
  [10_000_000_000, 2],
  [20_000_000_000, 3],
  [50_000_000_000, 1],
  [100_000_000_000, 2],
  [200_000_000_000, 3],
])

export function isTestFlightBillingTester(
  account: TestFlightBillingAccount | null | undefined
) {
  const email = account?.email?.trim().toLowerCase()
  if (!email) return false
  return (
    email.endsWith("@omniaura.ai") ||
    TESTFLIGHT_BILLING_EMAIL_ALLOWLIST.has(email)
  )
}

export function canShowTestFlightBillingFields(
  account: TestFlightBillingAccount | null | undefined
) {
  return isTestFlightBillingTester(account) && (account?.testBalance ?? 0) > 0
}

export function hasActiveTestFlightSubscription(
  account: TestFlightBillingAccount | null | undefined
) {
  if (!canShowTestFlightBillingFields(account)) return false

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

  return DITTO_PLAN_TIER_BY_EXACT_TEST_BALANCE.get(account?.testBalance ?? 0)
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
