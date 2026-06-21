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
