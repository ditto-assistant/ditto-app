import { isCrossToolIntent } from "@/api/crossTool"
import type { Acquisition } from "@/api/onboarding"

const IDENTIFIER = /^[a-z0-9][a-z0-9_-]{0,79}$/
const UTM_TOKEN = /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,119}$/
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
const volatileCreateKeys = new Map<string, string>()

export function stableOnboardingCreateKey(
  userId: string,
  templateId: string,
  acquisition: Acquisition
) {
  const key = `onboarding:create:${userId}:${templateId}:${JSON.stringify(acquisition)}`
  try {
    const stored = sessionStorage.getItem(key)
    if (stored) return stored
    const value = volatileCreateKeys.get(key) ?? crypto.randomUUID()
    volatileCreateKeys.set(key, value)
    sessionStorage.setItem(key, value)
    return value
  } catch {
    const value = volatileCreateKeys.get(key) ?? crypto.randomUUID()
    volatileCreateKeys.set(key, value)
    return value
  }
}

export function parseOnboardingAcquisition(
  params: URLSearchParams
): Acquisition {
  const acquisition: Acquisition = {}
  for (const key of KEYS) {
    const value = params.get(key)?.trim()
    if (!value) continue
    if (IDENTIFIER_KEYS.has(key) && !IDENTIFIER.test(value)) continue
    if (!IDENTIFIER_KEYS.has(key) && !UTM_TOKEN.test(value)) continue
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

/**
 * Closed 3-value enum describing whether auth runs inside X's in-app WebView,
 * another mobile in-app WebView, or a regular browser. Never emits raw UA text.
 */
export type BrowserContext = "x_in_app" | "in_app" | "browser"

export function detectBrowserContext(
  ua: string = typeof navigator !== "undefined" ? navigator.userAgent : ""
): BrowserContext {
  if (!ua) return "browser"
  if (/\bTwitter(?:Android|iPhone|iPad)?\b/i.test(ua)) return "x_in_app"
  if (/\b(FBAN|FBAV|Instagram|LinkedInApp|Line\/|MicroMessenger)\b/i.test(ua))
    return "in_app"
  return "browser"
}

/**
 * When a paid-ad or campaign link lands directly on /signup or /login with
 * top-level acquisition query params (no ?redirect=), synthesize the bounded
 * /onboarding?... destination so attribution is preserved after auth.
 */
export function directAcquisitionDestination(params: URLSearchParams): string {
  const acquisition = parseOnboardingAcquisition(params)
  if (Object.keys(acquisition).length === 0) return ""
  return onboardingDestination(params)
}

/**
 * The ad campaign a sign-up is headed for, for aggregate analytics only:
 * the allowlisted `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`
 * and `intent` inside a `/onboarding?...` destination (DITTO-2748). Empty for
 * any other destination.
 */
export function campaignOfDestination(
  destination: string
): Record<string, string> {
  try {
    const url = new URL(destination, "https://app.heyditto.ai")
    if (
      url.origin !== "https://app.heyditto.ai" ||
      url.pathname !== "/onboarding"
    )
      return {}
    const acquisition = parseOnboardingAcquisition(url.searchParams)
    if (!acquisition.utm_campaign) return {}
    const out: Record<string, string> = {
      utm_campaign: acquisition.utm_campaign,
    }
    if (acquisition.utm_source) out.utm_source = acquisition.utm_source
    if (acquisition.utm_medium) out.utm_medium = acquisition.utm_medium
    if (acquisition.utm_content) out.utm_content = acquisition.utm_content
    // Analytics gets the ad's intent only when it is one the app knows; a
    // crafted link's slug is reported as "other", never as its text.
    if (acquisition.intent) {
      out.intent = isCrossToolIntent(acquisition.intent)
        ? acquisition.intent
        : "other"
    }
    return out
  } catch {
    return {}
  }
}
