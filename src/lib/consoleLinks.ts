import { InAppBrowser } from "@capacitor/inappbrowser"
import { getAPIBaseURL } from "@/lib/apiBase"
import { isNativePlatform } from "@/lib/platform"

export type ConsoleSurface = "admin" | "developer"

const CONSOLE_ORIGINS: Record<ConsoleSurface, string> = {
  admin: "https://admin.heyditto.ai",
  developer: "https://developer.heyditto.ai",
}

export function buildConsoleURL(
  surface: ConsoleSurface,
  options: { companyID?: string; apiBaseURL?: string } = {}
) {
  const url = new URL(CONSOLE_ORIGINS[surface])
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
    await InAppBrowser.openInExternalBrowser({ url })
    return
  }

  window.open(url, "_blank", "noopener,noreferrer")
}

export function consoleSurfaceForSettingsTab(tab: string) {
  if (tab === "companies") return "admin" as const
  if (tab === "developer") return "developer" as const
  return null
}
