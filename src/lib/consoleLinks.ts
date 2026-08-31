import { InAppBrowser } from "@capacitor/inappbrowser"
import { getAPIBaseURL } from "@/lib/apiBase"
import { isNativePlatform } from "@/lib/platform"

export type ConsoleSurface = "admin" | "developer"

const DEFAULT_CONSOLE_ORIGINS: Record<ConsoleSurface, string> = {
  admin: "https://admin.heyditto.ai",
  developer: "https://developer.heyditto.ai",
}

const PREVIEW_HOST_SUFFIX: Record<ConsoleSurface, string> = {
  admin: "-console-admin.omni-aura.workers.dev",
  developer: "-console-platform.omni-aura.workers.dev",
}

export function resolveConsoleOrigin(
  surface: ConsoleSurface,
  configuredOrigin?: string
) {
  const fallback = DEFAULT_CONSOLE_ORIGINS[surface]
  if (!configuredOrigin?.trim()) return fallback

  try {
    const url = new URL(configuredOrigin)
    const trustedProductionHost = new URL(fallback).hostname
    const isTrustedHost =
      url.hostname === trustedProductionHost ||
      url.hostname.endsWith(PREVIEW_HOST_SUFFIX[surface])
    if (
      url.protocol !== "https:" ||
      !isTrustedHost ||
      url.username ||
      url.password ||
      url.port ||
      (url.pathname !== "/" && url.pathname !== "") ||
      url.search ||
      url.hash
    ) {
      return fallback
    }
    return url.origin
  } catch {
    return fallback
  }
}

function configuredConsoleOrigin(surface: ConsoleSurface) {
  const configured =
    surface === "admin"
      ? import.meta.env.VITE_ADMIN_CONSOLE_ORIGIN
      : import.meta.env.VITE_DEVELOPER_CONSOLE_ORIGIN
  return resolveConsoleOrigin(surface, configured)
}

export function buildConsoleURL(
  surface: ConsoleSurface,
  options: { companyID?: string; apiBaseURL?: string } = {}
) {
  const url = new URL(configuredConsoleOrigin(surface))
  const apiBaseURL = options.apiBaseURL ?? getAPIBaseURL()

  if (apiBaseURL !== "https://api.heyditto.ai") {
    url.searchParams.set("apiBase", apiBaseURL)
  }
  if (options.companyID) {
    url.searchParams.set("company", options.companyID)
  }

  return url.toString()
}

export async function openConsole(
  surface: ConsoleSurface,
  options?: { companyID?: string; apiBaseURL?: string }
) {
  const url = buildConsoleURL(surface, options)
  if (isNativePlatform()) {
    try {
      await InAppBrowser.openInExternalBrowser({ url })
      return "external" as const
    } catch {
      openInCurrentTab(url)
      return "same-tab" as const
    }
  }

  if (window.open(url, "_blank", "noopener,noreferrer")) {
    return "external" as const
  }
  openInCurrentTab(url)
  return "same-tab" as const
}

function openInCurrentTab(url: string) {
  const link = document.createElement("a")
  link.href = url
  link.target = "_self"
  link.rel = "noopener noreferrer"
  link.click()
}

export function consoleSurfaceForSettingsTab(tab: string) {
  if (tab === "companies") return "admin" as const
  if (tab === "developer") return "developer" as const
  return null
}
