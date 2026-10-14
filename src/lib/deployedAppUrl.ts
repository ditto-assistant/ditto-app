import { toast } from "sonner-solid"
import { openDeployedApp } from "@/api/deployedApps"
import { msg, type TranslateFn } from "@/i18n"
import { hasErrorStatus } from "@/types/errors"

const SERVICE_RE = /\b(ditto-app-[a-f0-9]{12})\b/

/** The Cloud Run service a deployed app's URL points at, if any. */
export function deployedAppServiceName(url?: string): string | undefined {
  return url ? SERVICE_RE.exec(url)?.[1] : undefined
}

/** Where to load a deployed app, and until when that address works. */
interface DeployedAppTarget {
  url: string
  /** A space session's expiry; absent for a public app. */
  expiresAt?: number
}

/**
 * The address to load a deployed app from. A public app keeps its own URL; a
 * space app (private to its space's members) refuses its run.app URL and is
 * opened through a session the backend mints for a member. null means the
 * caller may not open it (a space app and they are not a member, or are
 * signed out). Any other failure falls back to the stored URL, so a public
 * app keeps working when the session service is unavailable.
 */
async function resolveDeployedAppTarget(
  serviceUrl: string
): Promise<DeployedAppTarget | null> {
  const service = deployedAppServiceName(serviceUrl)
  if (!service) return { url: serviceUrl }
  try {
    const session = await openDeployedApp(service)
    if (session.access !== "space") return { url: serviceUrl }
    const expiresAt = session.expiresAt ? Date.parse(session.expiresAt) : NaN
    return Number.isFinite(expiresAt)
      ? { url: session.url, expiresAt }
      : { url: session.url }
  } catch (error) {
    // Not a member (404/403), or signed out (401): the stored URL of a space
    // app would only show the platform's refusal page.
    if ([401, 403, 404].some((status) => hasErrorStatus(error, status))) {
      return null
    }
    console.warn("[deployed-app] could not open a session", error)
    return { url: serviceUrl }
  }
}

/** The URL to load a deployed app from (see resolveDeployedAppTarget). */
export async function resolveDeployedAppUrl(
  serviceUrl: string
): Promise<string | null> {
  return (await resolveDeployedAppTarget(serviceUrl))?.url ?? null
}

/** How long before a session expires an embedded app gets a fresh one. */
export const SESSION_REFRESH_LEAD_MS = 5 * 60_000
const MIN_REFRESH_DELAY_MS = 30_000
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * Keeps an embedded deployed app pointed at a working address: resolves it,
 * and for a space app opens a fresh session shortly before the current one
 * expires, so a preview left open does not turn into the proxy's refusal.
 * onUrl receives null when the caller may not open the app. Returns a stop
 * function; nothing is delivered after it is called.
 */
export function watchDeployedAppUrl(
  serviceUrl: string,
  onUrl: (url: string | null) => void
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = () => {
    resolveDeployedAppTarget(serviceUrl)
      .then((target) => {
        if (stopped) return
        onUrl(target?.url ?? null)
        if (target?.expiresAt === undefined) return
        const delay = Math.min(
          MAX_TIMER_MS,
          Math.max(
            MIN_REFRESH_DELAY_MS,
            target.expiresAt - Date.now() - SESSION_REFRESH_LEAD_MS
          )
        )
        timer = setTimeout(run, delay)
      })
      .catch(() => {
        if (!stopped) onUrl(serviceUrl)
      })
  }
  run()
  return () => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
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
