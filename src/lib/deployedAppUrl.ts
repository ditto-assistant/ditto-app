import { toast } from "sonner-solid"
import { openDeployedApp } from "@/api/deployedApps"
import { msg, type TranslateFn } from "@/i18n"
import { hasErrorStatus } from "@/types/errors"

const SERVICE_RE = /\b(ditto-app-[a-f0-9]{12})\b/

/** The Cloud Run service a deployed app's URL points at, if any. */
export function deployedAppServiceName(url?: string): string | undefined {
  return url ? SERVICE_RE.exec(url)?.[1] : undefined
}

/**
 * The URL to load a deployed app from. A public app keeps its own URL; a
 * space app (private to its space's members) refuses its run.app URL and is
 * opened through a session the backend mints for a member. null means the
 * caller may not open it (a space app and they are not a member, or are
 * signed out).
 * Any other failure falls back to the stored URL, so a public app keeps
 * working when the session service is unavailable.
 */
export async function resolveDeployedAppUrl(
  serviceUrl: string
): Promise<string | null> {
  const service = deployedAppServiceName(serviceUrl)
  if (!service) return serviceUrl
  try {
    const session = await openDeployedApp(service)
    return session.access === "space" ? session.url : serviceUrl
  } catch (error) {
    // Not a member (404/403), or signed out (401): the stored URL of a space
    // app would only show the platform's refusal page.
    if ([401, 403, 404].some((status) => hasErrorStatus(error, status))) {
      return null
    }
    console.warn("[deployed-app] could not open a session", error)
    return serviceUrl
  }
}

/**
 * Opens a deployed app in a new tab. The tab is opened synchronously (inside
 * the click) so popup blockers allow it, then pointed at the resolved URL.
 */
export async function openDeployedAppInNewTab(
  serviceUrl: string,
  t: TranslateFn
): Promise<void> {
  const tab = window.open("about:blank", "_blank")
  if (!tab) {
    toast.error(t(msg("Allow pop-ups for Ditto to open the app in a new tab.")))
    return
  }
  const url = await resolveDeployedAppUrl(serviceUrl)
  if (!url) {
    tab.close()
    toast.error(t(msg("This app is private to its Space.")))
    return
  }
  tab.opener = null
  tab.location.href = url
}
