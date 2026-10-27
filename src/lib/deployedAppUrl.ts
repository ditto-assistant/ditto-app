import { toast } from "@/lib/toast"
import { openDeployedApp } from "@/api/deployedApps"
import { msg, type TranslateFn } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { getActiveAuth, onActiveAuthChanged } from "@/lib/firebase"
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
  /**
   * The stored URL, used because the app's access could not be learned
   * (signed out, or the session service failed): it opens a public app and
   * refuses a visitor to a space app.
   */
  unverified?: true
}

/** How long a public (or refused) answer is reused before asking again. */
const SETTLED_TTL_MS = 60_000
/** A space session is reused until this long before it expires. */
const SESSION_REUSE_MARGIN_MS = 30 * 60_000

// Resolved targets per signed-in account and service, so remounting a preview
// does not mint a new session (or wait on /open) every time. In-flight
// lookups are shared. Keyed by account because a space session is that
// member's: another account in the same tab (an in-app switch) must never be
// handed it. Nothing is cached while signed out.
const cache = new Map<
  string,
  { until: number; target: Promise<DeployedAppTarget | null> }
>()

const cacheKey = (uid: string, service: string) => uid + "\n" + service

// The account selected in Ditto (an in-app switch replaces the active Auth
// instance; Firebase's default app keeps the previous account).
function signedInUID(): string {
  return getActiveAuth().currentUser?.uid ?? ""
}

// Watchers to tell when a service's address may have changed.
const changeListeners = new Set<(service: string) => void>()

/**
 * Drops what is known about a service's address (its access changed) and
 * has every open preview of it resolve its address again.
 */
export function forgetDeployedApp(serviceUrlOrName: string): void {
  const service = deployedAppServiceName(serviceUrlOrName) ?? serviceUrlOrName
  for (const key of cache.keys()) {
    if (key.endsWith("\n" + service)) cache.delete(key)
  }
  for (const listener of [...changeListeners]) listener(service)
}

/** Test seam: forget every cached address and every watcher. */
export function forgetAllDeployedApps(): void {
  cache.clear()
  changeListeners.clear()
}

async function lookup(
  service: string,
  serviceUrl: string
): Promise<DeployedAppTarget | null> {
  try {
    const session = await openDeployedApp(service)
    if (session.access !== "space") return { url: serviceUrl }
    const expiresAt = session.expiresAt ? Date.parse(session.expiresAt) : NaN
    return Number.isFinite(expiresAt)
      ? { url: session.url, expiresAt }
      : { url: session.url }
  } catch (error) {
    // Not a member (404/403): the stored URL of a space app would only show
    // the platform's refusal page.
    if ([403, 404].some((status) => hasErrorStatus(error, status))) {
      return null
    }
    // A 401 (an expired sign-in) says nothing about the app; any other failure
    // is the session service's. Not cached: the next mount asks again.
    if (!hasErrorStatus(error, 401)) {
      console.warn("[deployed-app] could not open a session", error)
    }
    throw error
  }
}

/**
 * The address to load a deployed app from. A public app keeps its own URL; a
 * space app (private to its space's members) refuses its run.app URL and is
 * opened through a session the backend mints for a member. null means the
 * caller may not open it (a space app and they are not a member). Signed out,
 * nobody can say which an app is, so the stored URL is used: a public app
 * opens and a space app's own URL refuses the visitor. Any other failure also
 * falls back to the stored URL, so a public app keeps working when the
 * session service is unavailable.
 */
async function resolveDeployedAppTarget(
  serviceUrl: string
): Promise<DeployedAppTarget | null> {
  const service = deployedAppServiceName(serviceUrl)
  if (!service) return { url: serviceUrl }
  const uid = signedInUID()
  // Signed out: the backend only answers members, so there is nothing to ask
  // and nothing to cache.
  if (!uid) return { url: serviceUrl, unverified: true }
  const key = cacheKey(uid, service)
  const now = Date.now()
  const hit = cache.get(key)
  // A later caller gets the same fallback as the first: a shared lookup that
  // rejects must not reach a caller without one.
  if (hit && hit.until > now) {
    return hit.target.catch(() => ({ url: serviceUrl, unverified: true }))
  }
  const target = lookup(service, serviceUrl)
  // Shared until it settles, however long the lookup takes: a caller arriving
  // while it is in flight must join it rather than mint a second session.
  const entry = { until: Infinity, target }
  cache.set(key, entry)
  try {
    const resolved = await target
    entry.until =
      resolved?.expiresAt !== undefined
        ? resolved.expiresAt - SESSION_REUSE_MARGIN_MS
        : Date.now() + SETTLED_TTL_MS
    return resolved
  } catch {
    if (cache.get(key) === entry) cache.delete(key)
    return { url: serviceUrl, unverified: true }
  }
}

/** The URL to load a deployed app from (see resolveDeployedAppTarget). */
export async function resolveDeployedAppUrl(
  serviceUrl: string
): Promise<string | null> {
  return (await resolveDeployedAppTarget(serviceUrl))?.url ?? null
}

/**
 * Resolves an embedded deployed app's address and hands it to onUrl (null
 * when the caller may not open it). It is resolved again only when the app's
 * access changes (forgetDeployedApp): a session URL is wrong for an app made
 * public, and a public URL refuses everyone once it is Space-only. Otherwise
 * the page is never reloaded onto a new session: the backend slides a session
 * forward while it is in use. A change of signed-in account delivers null at
 * once, then the new account's address. Returns a stop function; nothing is delivered
 * after it is called.
 *
 * onUrl receives undefined while the address is being resolved again for a
 * different account: the previous account's session must leave the page at
 * once, but that is not a refusal.
 */
export function watchDeployedAppUrl(
  serviceUrl: string,
  onUrl: (url: string | null | undefined) => void
): () => void {
  let stopped = false
  // Only the latest resolution is delivered.
  let generation = 0
  // A space session is the signed-in member's. When the account changes,
  // whether by an in-app switch (a different active Auth instance) or a
  // sign-in or sign-out within the active one, the page already holding the
  // old session is cleared at once, then resolved again for the new account.
  // undefined: the account is not known yet, either because one was just
  // selected or because Firebase is still restoring the persisted user on
  // first load (currentUser null until then). Nothing resolves until the
  // observer reports it, which Firebase does once that state is known:
  // resolving as though signed out could load a space app's refusing URL.
  let uid: string | undefined = signedInUID() || undefined
  // Every path resolves through here, including an access change
  // (forgetDeployedApp), so none of them can run while the account is
  // unknown. The observer's report resolves afterwards, and forgetting has
  // already cleared the cache it would read.
  const resolve = () => {
    if (uid === undefined) return
    const mine = ++generation
    const deliver = (url: string | null) => {
      if (!stopped && mine === generation) onUrl(url)
    }
    resolveDeployedAppUrl(serviceUrl)
      .then(deliver)
      .catch(() => deliver(serviceUrl))
  }
  const service = deployedAppServiceName(serviceUrl)
  const listener = (changed: string) => {
    if (changed === service) resolve()
  }
  if (service) changeListeners.add(listener)
  const accountIs = (next: string) => {
    if (next === uid) return
    const shown = uid !== undefined
    uid = next
    if (shown && !stopped) onUrl(undefined)
    resolve()
  }
  const watchUser = (activeAuth: ReturnType<typeof getActiveAuth>) =>
    activeAuth.onAuthStateChanged((user) => accountIs(user?.uid ?? ""))
  let unsubscribeUser = watchUser(getActiveAuth())
  const unsubscribeActive = onActiveAuthChanged((nextAuth) => {
    unsubscribeUser()
    // The previous account's session goes at once, and a resolution still in
    // flight for it is dropped. The newly selected instance may still be
    // restoring its user (currentUser null until then), so nothing resolves
    // until its observer reports who is signed in: resolving now could load
    // a space app's refusing URL as though signed out.
    uid = undefined
    generation++
    if (!stopped) onUrl(undefined)
    unsubscribeUser = watchUser(nextAuth)
  })
  resolve()
  return () => {
    stopped = true
    unsubscribeActive()
    unsubscribeUser()
    changeListeners.delete(listener)
  }
}

/**
 * Copies a deployed app's link. A space app's own URL refuses everyone but
 * Ditto's proxy, so for one it explains how members open it instead of
 * copying a link that would show Google's 403. When the access could not be
 * learned, the link is copied with that caveat rather than refused, so a
 * public app's link stays copyable.
 */
export async function copyDeployedAppLink(
  serviceUrl: string,
  t: TranslateFn
): Promise<void> {
  const target = await resolveDeployedAppTarget(serviceUrl)
  if (target === null || target.url !== serviceUrl) {
    toast.info(
      t(
        msg(
          "This app is private to its Space, so its link only works from Ditto. Members open it from the project with Open app."
        )
      )
    )
    return
  }
  if (!(await copyTextToClipboard(serviceUrl))) {
    toast.error(t(msg("Couldn't copy the app link.")))
  } else if (target.unverified) {
    toast.info(
      t(
        msg(
          "App link copied. If the app is private to its Space, the link only works for members opening it from Ditto."
        )
      )
    )
  } else {
    toast.success(t(msg("App link copied")))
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
  // Before the lookup: the blank tab must never hold a handle on Ditto, even
  // if it is navigated elsewhere while the lookup is in flight.
  tab.opener = null
  // Whatever happens, the tab this opened goes somewhere.
  const url = await resolveDeployedAppUrl(serviceUrl).catch(() => serviceUrl)
  // Closed while the lookup ran: navigating a closed window can throw.
  if (tab.closed) return
  if (!url) {
    tab.close()
    toast.error(t(msg("This app is private to its Space.")))
    return
  }
  tab.location.href = url
}
