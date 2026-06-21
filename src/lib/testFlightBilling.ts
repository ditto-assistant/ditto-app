import { getAPIBaseURL, getDevAPIBaseOptionByURL } from "@/lib/apiBase"

type TestFlightBillingAccount = {
  testPlanTier?: number
  testSubscriptionStatus?: string
}

function isStagingAPIBase(url: string) {
  return getDevAPIBaseOptionByURL(url)?.id.startsWith("staging-") === true
}

export function shouldHonorTestFlightBillingState() {
  if (import.meta.env.MODE === "staging") return true
  if (isStagingAPIBase(getAPIBaseURL())) return true
  if (typeof window === "undefined") return false
  return window.location.hostname.includes("staging")
}

export function hasActiveTestFlightSubscription(
  account: TestFlightBillingAccount | null | undefined
) {
  if (!shouldHonorTestFlightBillingState()) return false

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
  const normalizedTierName = tierName?.trim()
  if (normalizedTierName) return `${normalizedTierName} - TestFlight`
  if ((tierNumber ?? 0) > 0) return `Tier ${tierNumber} - TestFlight`
  return "TestFlight"
}
