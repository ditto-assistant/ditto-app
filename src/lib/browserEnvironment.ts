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
  screenWidth?: number
  screenHeight?: number
  availWidth?: number
  availHeight?: number
  devicePixelRatio?: number
  colorDepth?: number
  hardwareConcurrency?: number
  deviceMemory?: number
  maxTouchPoints?: number
  webglVendor?: string
  webglRenderer?: string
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
  const ordered: string[] = []
  const push = (raw: string | undefined) => {
    const tag = String(raw || "")
      .trim()
      .replace(/_/g, "-")
    if (!tag || tag.length > 32) return
    const key = tag.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    ordered.push(tag)
  }
  const candidates =
    languages && languages.length > 0 ? languages : fallback ? [fallback] : []
  for (const raw of candidates) push(raw)
  if (ordered.length === 0) return ""
  const primary = ordered[0]
  if (primary.includes("-")) {
    const base = primary.split("-")[0]
    push(base)
    const baseIndex = ordered.findIndex(
      (tag) => tag.toLowerCase() === base.toLowerCase()
    )
    if (baseIndex > 1) ordered.splice(1, 0, ordered.splice(baseIndex, 1)[0])
  }
  return ordered
    .slice(0, 4)
    .map((tag, idx) =>
      idx === 0 ? tag : `${tag};q=${Math.max(0.1, 1 - idx * 0.1).toFixed(1)}`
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

function readWebGLInfo(): { vendor: string; renderer: string } {
  if (typeof document === "undefined") return { vendor: "", renderer: "" }
  try {
    const canvas = document.createElement("canvas")
    const gl =
      canvas.getContext("webgl2") ||
      canvas.getContext("webgl") ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null)
    if (!gl) return { vendor: "", renderer: "" }
    try {
      const ext = gl.getExtension("WEBGL_debug_renderer_info")
      if (!ext) return { vendor: "", renderer: "" }
      const vendor = String(
        gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || ""
      ).trim()
      const renderer = String(
        gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ""
      ).trim()
      return { vendor, renderer }
    } finally {
      try {
        gl.getExtension("WEBGL_lose_context")?.loseContext()
      } catch {
        // Ignore cleanup errors.
      }
    }
  } catch {
    return { vendor: "", renderer: "" }
  }
}

/**
 * Collects non-secret browser environment metadata from Web, PWA, or Desktop
 * renderer runtimes so the cloud computer browser can mirror the user's real
 * timezone, locale, Accept-Language, screen/hardware profile, and desktop OS.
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

  if (typeof window !== "undefined") {
    const scr = window.screen
    if (scr) {
      if (Number.isFinite(scr.width) && scr.width >= 320) {
        out.screenWidth = Math.round(scr.width)
      }
      if (Number.isFinite(scr.height) && scr.height >= 320) {
        out.screenHeight = Math.round(scr.height)
      }
      if (Number.isFinite(scr.availWidth) && scr.availWidth >= 320) {
        out.availWidth = Math.round(scr.availWidth)
      }
      if (Number.isFinite(scr.availHeight) && scr.availHeight >= 320) {
        out.availHeight = Math.round(scr.availHeight)
      }
      if (Number.isFinite(scr.colorDepth) && scr.colorDepth >= 16) {
        out.colorDepth = Math.round(scr.colorDepth)
      }
    }
    if (
      Number.isFinite(window.devicePixelRatio) &&
      window.devicePixelRatio >= 0.5 &&
      window.devicePixelRatio <= 4
    ) {
      out.devicePixelRatio = Math.round(window.devicePixelRatio * 100) / 100
    }
  }

  if (
    Number.isFinite(navigator.hardwareConcurrency) &&
    navigator.hardwareConcurrency >= 1 &&
    navigator.hardwareConcurrency <= 128
  ) {
    out.hardwareConcurrency = Math.round(navigator.hardwareConcurrency)
  }
  const navMem = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory
  if (typeof navMem === "number" && Number.isFinite(navMem) && navMem >= 0.25) {
    out.deviceMemory = navMem
  }
  if (
    Number.isFinite(navigator.maxTouchPoints) &&
    navigator.maxTouchPoints >= 0 &&
    navigator.maxTouchPoints <= 20
  ) {
    out.maxTouchPoints = Math.round(navigator.maxTouchPoints)
  }

  if (!mobile) {
    const gl = readWebGLInfo()
    if (gl.vendor) out.webglVendor = gl.vendor
    if (gl.renderer) out.webglRenderer = gl.renderer
  }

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
