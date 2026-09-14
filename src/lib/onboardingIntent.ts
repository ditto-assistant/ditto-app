import type { Acquisition } from "@/api/onboarding"

const IDENTIFIER = /^[a-z0-9_-]+$/
const IDENTIFIER_KEYS = new Set(["template", "intent", "audience", "landing"])
const KEYS = [
  "template",
  "intent",
  "audience",
  "landing",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const

export function parseOnboardingAcquisition(
  params: URLSearchParams
): Acquisition {
  const acquisition: Acquisition = {}
  for (const key of KEYS) {
    const value = params.get(key)?.trim()
    if (!value || value.length > 120) continue
    if (IDENTIFIER_KEYS.has(key) && !IDENTIFIER.test(value)) continue
    acquisition[key] = value
  }
  return acquisition
}

export function onboardingDestination(params: URLSearchParams): string {
  const bounded = new URLSearchParams()
  for (const [key, value] of Object.entries(
    parseOnboardingAcquisition(params)
  )) {
    if (value) bounded.set(key, value)
  }
  const journey = params.get("journey")?.trim()
  if (journey && journey.length <= 120 && /^[A-Za-z0-9_-]+$/.test(journey)) {
    bounded.set("journey", journey)
  }
  return `/onboarding${bounded.size ? `?${bounded}` : ""}`
}

export function onboardingSignupPath(params: URLSearchParams): string {
  return `/signup?redirect=${encodeURIComponent(onboardingDestination(params))}`
}

export function isGoogleDocsNotionDestination(destination: string): boolean {
  try {
    const url = new URL(destination, "https://app.heyditto.ai")
    return (
      url.origin === "https://app.heyditto.ai" &&
      url.pathname === "/onboarding" &&
      url.searchParams.get("template") === "google-docs-notion"
    )
  } catch {
    return false
  }
}
