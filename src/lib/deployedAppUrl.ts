import { openDeployedApp } from "@/api/deployedApps"

const SERVICE_RE = /\b(ditto-app-[a-f0-9]{12})\b/

/** The Cloud Run service a deployed app's URL points at, if any. */
export function deployedAppServiceName(url?: string): string | undefined {
  return url ? SERVICE_RE.exec(url)?.[1] : undefined
}

/**
 * The URL to load a deployed app from. A public app keeps its own URL; a
 * space app (private to its space's members) refuses its run.app URL and is
 * opened through a session the backend mints for a member. Falls back to the
 * stored URL when the session cannot be resolved, which for a space app shows
 * the platform's own refusal rather than nothing.
 */
export async function resolveDeployedAppUrl(
  serviceUrl: string
): Promise<string> {
  const service = deployedAppServiceName(serviceUrl)
  if (!service) return serviceUrl
  try {
    const session = await openDeployedApp(service)
    return session.access === "space" ? session.url : serviceUrl
  } catch (error) {
    console.warn("[deployed-app] could not open a session", error)
    return serviceUrl
  }
}

/**
 * Opens a deployed app in a new tab. The tab is opened synchronously (inside
 * the click) so popup blockers allow it, then pointed at the resolved URL.
 */
export async function openDeployedAppInNewTab(
  serviceUrl: string
): Promise<void> {
  const tab = window.open("about:blank", "_blank")
  const url = await resolveDeployedAppUrl(serviceUrl)
  if (tab) {
    tab.opener = null
    tab.location.href = url
    return
  }
  window.open(url, "_blank", "noopener,noreferrer")
}
