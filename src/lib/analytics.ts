/**
 * Plausible analytics for the app, limited to product signal (DITTO-2772).
 *
 * Domain Configuration:
 * - Production: assistant.heyditto.ai
 * - Staging: staging-assistant.heyditto.ai
 * - Development and every other mode: disabled (no tracking)
 *
 * What may reach Plausible is decided HERE, not at the ~270 call sites:
 *
 * - Event props pass a typed allowlist of keys (`ANALYTICS_PROP_KEYS`) and a
 *   value check (`isSafeAnalyticsString`). Anything else is dropped: emails,
 *   ids of user objects, user-chosen names, memory fact topics, error text and
 *   stacks. Error events keep a coarse class (`analyticsErrorType` in
 *   `@/lib/analyticsLabels`) only.
 * - Every request's URL is redacted (`redactAnalyticsUrl`): capability tokens
 *   and ids in the path become placeholders, the query string and hash are
 *   dropped except `utm_*` campaign tags. The old CDN script sent
 *   `location.href` with EVERY event, so `/companies/join/<token>`,
 *   `?graph=app_<id>_<uid>` and OAuth `?code=` went out with each click.
 * - Pageviews are manual (`autoCapturePageviews: false`), with a redacted URL,
 *   and `transformRequest` re-applies all of the above to every event payload
 *   the tracker builds and cuts the referrer to its origin. (The tracker's
 *   engagement pings do not pass through `transformRequest`; they reuse the
 *   URL and props of the last, already sanitized, pageview.) This mirrors
 *   landing-astro's `sanitizeAnalyticsPayload`.
 *
 * Dual-send (DITTO-3472): every pageview and `track()` event handed to
 * Plausible is also queued, after the same sanitization, for our own
 * cookieless endpoint (`@/lib/analyticsFirstParty`), behind the same
 * automation and self-exclusion gate the tracker applies before it sends
 * (`isTrackerIgnored`), so both sinks count the same events. Nothing is sent to
 * either when the visitor opted out (`setAnalyticsOptOut`), sends Global
 * Privacy Control, or sets Do Not Track. Analytics writes no cookie and no
 * storage key; only the explicit opt-out control writes
 * `ditto_analytics_optout`.
 *
 * The tracker is the official npm build, bundled and loaded lazily, so no
 * third-party script runs in the app origin. The rules live in
 * `@/lib/analyticsPrivacy`; `analytics.privacy.test.ts` scans
 * every `track()` call and fails on a forbidden key or value.
 */
import type {
  PlausibleEventOptions,
  PlausibleRequestPayload,
} from "@plausible-analytics/tracker"
import { getAPIBaseURL } from "./apiBase"
import {
  createFirstPartyTransport,
  FIRST_PARTY_ANALYTICS_PATH,
  type FirstPartyTransport,
} from "./analyticsFirstParty"
import {
  type AnalyticsProps,
  isSafeAnalyticsEventName,
  redactAnalyticsUrl,
  sanitizeAnalyticsPayload,
  sanitizeAnalyticsProps,
  sanitizeFirstPartyEvent,
} from "./analyticsPrivacy"

export {
  ANALYTICS_PATH_HEADS,
  ANALYTICS_PATH_WORDS,
  ANALYTICS_PROP_KEYS,
  isSafeAnalyticsString,
  redactAnalyticsPath,
  redactAnalyticsUrl,
  sanitizeAnalyticsPayload,
  sanitizeAnalyticsProps,
  sanitizeFirstPartyEvent,
} from "./analyticsPrivacy"
export type {
  AnalyticsPropKey,
  AnalyticsProps,
  AnalyticsPropValue,
  FirstPartyAnalyticsEvent,
} from "./analyticsPrivacy"

/**
 * The only storage key analytics code touches, and only through
 * `setAnalyticsOptOut`, the explicit user control. Tracking never writes it.
 */
export const ANALYTICS_OPT_OUT_KEY = "ditto_analytics_optout"

/**
 * An opt-out made this page load. It holds even when storage is blocked and
 * `setAnalyticsOptOut` could not persist it.
 */
let optedOutThisSession = false

/** Whether the visitor opted out with the explicit control. */
export function isAnalyticsOptedOut(): boolean {
  if (optedOutThisSession) return true
  try {
    return window.localStorage.getItem(ANALYTICS_OPT_OUT_KEY) === "1"
  } catch {
    // Blocked storage holds no saved opt-out: nothing could have written one.
    return false
  }
}

/**
 * The explicit opt-out control. Opting out also drops anything queued and
 * not yet sent.
 */
export function setAnalyticsOptOut(optOut: boolean): void {
  optedOutThisSession = optOut
  try {
    if (optOut) window.localStorage.setItem(ANALYTICS_OPT_OUT_KEY, "1")
    else window.localStorage.removeItem(ANALYTICS_OPT_OUT_KEY)
  } catch {
    // Storage blocked: the browser's own privacy signals still apply.
  }
  if (optOut) {
    pending.length = 0
    firstParty?.clear()
    silenceTrackerEngagement()
  }
}

/**
 * Stop a loaded tracker's engagement pings, which never pass through
 * `transformRequest`. The tracker stops them itself when it drops a
 * pageview, and with suppression now on `transformRequest` drops this one,
 * so nothing is sent. The next pageview the tracker accepts restarts them.
 */
function silenceTrackerEngagement(): void {
  try {
    emitToTracker?.("pageview", {
      url: redactAnalyticsUrl(window.location.href),
    })
  } catch {
    // The tracker is third-party code; see track().
  }
}

/**
 * Whether nothing may be sent: an explicit opt-out, Global Privacy Control,
 * or Do Not Track. Read on every event, so a change applies immediately.
 */
export function isAnalyticsSuppressed(): boolean {
  try {
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
    if (nav.globalPrivacyControl === true) return true
    if (nav.doNotTrack === "1") return true
  } catch {
    // Treat an unreadable navigator as no signal.
  }
  return isAnalyticsOptedOut()
}

/** The tracker's own localhost pattern. */
const LOCAL_HOSTNAME = /^localhost$|^127(\.[0-9]+){0,2}\.[0-9]+$|^\[::1?\]$/

/**
 * What the Plausible tracker drops before `transformRequest` ever runs
 * (tracker `track.js`): a page served from localhost, 127.x, [::1] or
 * `file:` (which includes the Capacitor native shells), automated browsers
 * (`navigator.webdriver`, Cypress, PhantomJS, Nightmare) and a browser that
 * set `plausible_ignore`. The
 * first-party sink applies the same gate, so the two sinks agree during the
 * dual-send comparison and crawlers stay out of our counts after cutover.
 * Read only, never written.
 */
export function isTrackerIgnored(): boolean {
  try {
    if (
      LOCAL_HOSTNAME.test(window.location.hostname) ||
      window.location.protocol === "file:"
    )
      return true
  } catch {
    // Unreadable: no signal.
  }
  try {
    const w = window as Window & {
      Cypress?: unknown
      _phantom?: unknown
      __nightmare?: unknown
    }
    if (navigator.webdriver || w.Cypress || w._phantom || w.__nightmare)
      return true
  } catch {
    // Unreadable: no signal.
  }
  try {
    return window.localStorage.getItem("plausible_ignore") === "true"
  } catch {
    return false
  }
}

/**
 * The tracker's last check on its event payloads: nothing while suppressed,
 * otherwise the usual sanitization.
 */
export function transformAnalyticsRequest(
  payload: PlausibleRequestPayload
): PlausibleRequestPayload | null {
  if (isAnalyticsSuppressed()) return null
  return sanitizeAnalyticsPayload(payload)
}

const getAnalyticsDomain = (): string | null => {
  const mode = import.meta.env.MODE
  switch (mode) {
    case "production":
      return "assistant.heyditto.ai"
    case "staging":
      return "staging-assistant.heyditto.ai"
    default:
      return null // No tracking in development
  }
}

export const ANALYTICS_DOMAIN = getAnalyticsDomain()

type Emit = (eventName: string, options: PlausibleEventOptions) => void

/** Set once the tracker module has loaded and `init` ran. */
let emitToTracker: Emit | undefined
/** Events fired before the tracker loaded, replayed once it has. */
const pending: Array<[string, PlausibleEventOptions]> = []
const MAX_PENDING = 50

/** The first-party queue; set only in production and staging. */
let firstParty: FirstPartyTransport | undefined
/** document.referrer goes with the first pageview of a page load only. */
let referrerSent = false

function firstPartyEndpoint(): string | null {
  try {
    return new URL(FIRST_PARTY_ANALYTICS_PATH, getAPIBaseURL()).toString()
  } catch {
    return null
  }
}

function emitFirstParty(eventName: string, options: PlausibleEventOptions) {
  if (!firstParty || isTrackerIgnored()) return
  let referrer: string | undefined
  if (eventName === "pageview" && !referrerSent) {
    referrerSent = true
    referrer = document.referrer
  }
  const event = sanitizeFirstPartyEvent(
    eventName,
    options.url ?? "",
    options.props as Record<string, unknown> | undefined,
    referrer
  )
  if (event) firstParty.enqueue(event)
}

function emit(eventName: string, options: PlausibleEventOptions): void {
  if (isAnalyticsSuppressed()) return
  try {
    emitFirstParty(eventName, options)
  } catch {
    // Never let the first-party queue stop the Plausible send, or throw.
  }
  try {
    loadTracker()
    if (emitToTracker) emitToTracker(eventName, options)
    else if (pending.length < MAX_PENDING) pending.push([eventName, options])
  } catch {
    // The tracker is third-party code; see track().
  }
}

let lastPageviewPath: string | null = null

/**
 * One pageview per pathname change, as the auto-capturing script counted
 * them, but with the redacted URL.
 */
function recordPageview(): void {
  const path = window.location.pathname
  if (path === lastPageviewPath) return
  lastPageviewPath = path
  emit("pageview", { url: redactAnalyticsUrl(window.location.href) })
}

/**
 * The installed capture, kept on `window` so a second evaluation of this
 * module (HMR, tests) replaces it instead of counting every pageview twice.
 */
const CAPTURE_KEY = "__dittoPageviewCapture"
const FIRST_PARTY_KEY = "__dittoFirstPartyAnalytics"
type CaptureWindow = Window & {
  [CAPTURE_KEY]?: { uninstall: () => void }
  [FIRST_PARTY_KEY]?: FirstPartyTransport
}

/** Install the first-party queue, replacing one a previous evaluation left. */
function installFirstParty(): void {
  const captureWindow = window as CaptureWindow
  captureWindow[FIRST_PARTY_KEY]?.uninstall()
  firstParty = createFirstPartyTransport({
    endpoint: firstPartyEndpoint,
    suppressed: isAnalyticsSuppressed,
  })
  captureWindow[FIRST_PARTY_KEY] = firstParty
}

function installPageviewCapture(): void {
  const captureWindow = window as CaptureWindow
  captureWindow[CAPTURE_KEY]?.uninstall()
  const history = window.history
  const pushState = history.pushState
  const replaceState = history.replaceState
  const capturedPushState = function (
    this: History,
    ...args: Parameters<History["pushState"]>
  ) {
    pushState.apply(this, args)
    recordPageview()
  }
  // Redirects (`navigate(path, { replace: true })`) change the path without
  // a push; recordPageview ignores replaces that keep the same path.
  const capturedReplaceState = function (
    this: History,
    ...args: Parameters<History["replaceState"]>
  ) {
    replaceState.apply(this, args)
    recordPageview()
  }
  const onPageshow = (event: PageTransitionEvent) => {
    if (!event.persisted) return
    lastPageviewPath = null
    recordPageview()
  }
  history.pushState = capturedPushState
  history.replaceState = capturedReplaceState
  window.addEventListener("popstate", recordPageview)
  window.addEventListener("pageshow", onPageshow)
  captureWindow[CAPTURE_KEY] = {
    uninstall: () => {
      if (history.pushState === capturedPushState) history.pushState = pushState
      if (history.replaceState === capturedReplaceState)
        history.replaceState = replaceState
      window.removeEventListener("popstate", recordPageview)
      window.removeEventListener("pageshow", onPageshow)
    },
  }
  recordPageview()
}

let trackerRequested = false

/**
 * Load the Plausible tracker once, on the first event that may be sent: a
 * visitor who opted out (or sends GPC/DNT) never loads it at all.
 */
function loadTracker(): void {
  const domain = ANALYTICS_DOMAIN
  if (!domain || trackerRequested) return
  trackerRequested = true
  import("@plausible-analytics/tracker")
    .then(({ init, track: trackerTrack }) => {
      init({
        domain,
        autoCapturePageviews: false,
        hashBasedRouting: false,
        outboundLinks: false,
        fileDownloads: false,
        formSubmissions: false,
        bindToWindow: false,
        transformRequest: transformAnalyticsRequest,
      })
      emitToTracker = trackerTrack
      // Straight to the tracker: these already went to the first-party queue.
      const queued = pending.splice(0)
      if (isAnalyticsSuppressed()) return
      for (const [eventName, options] of queued) {
        try {
          trackerTrack(eventName, options)
        } catch {
          // The tracker is third-party code; see track().
        }
      }
    })
    .catch(() => {
      // A blocked or failed load is final: drop what is queued and anything
      // later, rather than queueing events that can never be sent.
      emitToTracker = () => {}
      pending.length = 0
    })
}

/**
 * Start the first-party queue and pageview capture; the first sendable event
 * loads the tracker. Only runs in production/staging. Events queue until the
 * tracker loads; a blocked or failed load drops them and never affects the
 * app.
 */
const initPlausible = () => {
  if (!ANALYTICS_DOMAIN) return
  installFirstParty()
  installPageviewCapture()
}

// Auto-start on module load
if (typeof window !== "undefined") {
  initPlausible()
}

/**
 * Track a custom event. Props are limited to `ANALYTICS_PROP_KEYS` with safe
 * values, and the event carries the redacted page URL. Events are queued if
 * called before the tracker loads. No-op in development.
 */
export const track = (eventName: string, props?: AnalyticsProps): void => {
  if (!ANALYTICS_DOMAIN || typeof window === "undefined") return
  try {
    if (!isSafeAnalyticsEventName(eventName)) return
    const clean = sanitizeAnalyticsProps(props)
    emit(eventName, {
      url: redactAnalyticsUrl(window.location.href),
      ...(clean ? { props: clean } : {}),
    })
  } catch {
    // Reporting must never be able to cause the thing it reports: track() is
    // called from inside error-boundary fallbacks, INCLUDING the app-root one,
    // and a throw there escapes the outermost boundary — a white screen caused
    // by the telemetry meant to make white screens visible. A dropped event is
    // always the better trade.
  }
}
