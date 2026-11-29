import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { resolveBrowserTimezone } from "@/lib/time"

const ClientBrowserEnvironmentResponseSchema = z.object({
  ok: z.boolean().optional(),
})

export interface ClientBrowserEnvironment {
  userAgent?: string
  platform?: string
  platformVersion?: string
  navigatorPlatform?: string
  arch?: string
  bitness?: string
  mobile?: boolean
  locale?: string
  acceptLanguage?: string
  timezone?: string
}

interface NavigatorUAData {
  platform?: string
  mobile?: boolean
  getHighEntropyValues?: (hints: string[]) => Promise<{
    platform?: string
    platformVersion?: string
    architecture?: string
    bitness?: string
    mobile?: boolean
  }>
}

function buildAcceptLanguage(
  languages?: readonly string[],
  fallback?: string
): string {
  const seen = new Set<string>()
  const list: string[] = []
  const candidates =
    languages && languages.length > 0 ? languages : fallback ? [fallback] : []
  for (const raw of candidates) {
    const tag = String(raw || "").trim()
    if (!tag || seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    list.push(tag)
    if (list.length >= 4) break
  }
  if (list.length === 0) return ""
  if (list.length === 1) {
    const base = list[0].split("-")[0]
    if (base && base.toLowerCase() !== list[0].toLowerCase()) {
      return `${list[0]},${base};q=0.9`
    }
    return list[0]
  }
  return list
    .map((tag, idx) =>
      idx === 0 ? tag : `${tag};q=${Math.max(0.5, 1 - idx * 0.1).toFixed(1)}`
    )
    .join(",")
}

function inferPlatformFromNavigator(
  ua: string,
  navPlatform: string
): { platform?: string; mobile: boolean } {
  const l = ua.toLowerCase()
  const p = navPlatform.toLowerCase()
  if (
    l.includes("iphone") ||
    l.includes("ipad") ||
    p.includes("iphone") ||
    p.includes("ipad")
  ) {
    return { platform: "iOS", mobile: true }
  }
  if (l.includes("android")) {
    return { platform: "Android", mobile: true }
  }
  if (l.includes("macintosh") || l.includes("mac os x") || p.includes("mac")) {
    return { platform: "macOS", mobile: false }
  }
  if (l.includes("windows") || p.includes("win")) {
    return { platform: "Windows", mobile: false }
  }
  if (l.includes("linux") || p.includes("linux")) {
    return { platform: "Linux", mobile: false }
  }
  return { mobile: l.includes("mobile") }
}

/**
 * Collects non-secret browser environment metadata from Web, PWA, or Desktop
 * renderer runtimes so the cloud computer browser can mirror the user's real
 * timezone, locale, Accept-Language, and desktop OS profile.
 */
export async function collectWebBrowserEnvironment(): Promise<ClientBrowserEnvironment> {
  if (typeof navigator === "undefined") return {}

  const userAgent = (navigator.userAgent || "").trim()
  const navigatorPlatform = (navigator.platform || "").trim()
  const locale = (navigator.language || "").trim()
  const acceptLanguage = buildAcceptLanguage(navigator.languages, locale)
  const timezone = resolveBrowserTimezone() || ""

  const inferred = inferPlatformFromNavigator(userAgent, navigatorPlatform)
  let platform = inferred.platform
  let platformVersion = ""
  let arch = ""
  let bitness = ""
  let mobile = inferred.mobile

  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUAData })
    .userAgentData
  if (uaData) {
    if (typeof uaData.mobile === "boolean") {
      mobile = uaData.mobile
    }
    if (uaData.platform) {
      platform = uaData.platform
    }
    if (typeof uaData.getHighEntropyValues === "function") {
      try {
        const high = await uaData.getHighEntropyValues([
          "platform",
          "platformVersion",
          "architecture",
          "bitness",
          "mobile",
        ])
        if (high?.platform) platform = high.platform
        if (high?.platformVersion) platformVersion = high.platformVersion
        if (high?.architecture) arch = high.architecture
        if (high?.bitness) bitness = high.bitness
        if (typeof high?.mobile === "boolean") mobile = high.mobile
      } catch {
        // High-entropy hints are optional; fall back to basic navigator fields.
      }
    }
  }

  const out: ClientBrowserEnvironment = {}
  if (userAgent) out.userAgent = userAgent
  if (platform) out.platform = platform
  if (platformVersion) out.platformVersion = platformVersion
  if (navigatorPlatform) out.navigatorPlatform = navigatorPlatform
  if (arch) out.arch = arch
  if (bitness) out.bitness = bitness
  if (mobile) out.mobile = true
  if (locale) out.locale = locale
  if (acceptLanguage) out.acceptLanguage = acceptLanguage
  if (timezone) out.timezone = timezone
  return out
}

export async function syncClientBrowserEnvironment(
  env: ClientBrowserEnvironment
): Promise<void> {
  await fetchDittoAPIOrThrow(
    "/api/v5/desktop/egress/environment",
    ClientBrowserEnvironmentResponseSchema,
    {
      method: "PUT",
      body: env,
    }
  )
}
