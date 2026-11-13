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
 *   and `transformRequest` re-applies all of the above to every payload the
 *   tracker builds, engagement pings included, and cuts the referrer to its
 *   origin. This mirrors landing-astro's `sanitizeAnalyticsPayload`.
 *
 * The tracker is the official npm build, bundled and loaded lazily, so no
 * third-party script runs in the app origin. The rules live in
 * `@/lib/analyticsPrivacy`; `analytics.privacy.test.ts` scans
 * every `track()` call and fails on a forbidden key or value.
 */
import type { PlausibleEventOptions } from "@plausible-analytics/tracker"
import {
  type AnalyticsProps,
  isSafeAnalyticsEventName,
  redactAnalyticsUrl,
  sanitizeAnalyticsPayload,
  sanitizeAnalyticsProps,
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
} from "./analyticsPrivacy"
export type {
  AnalyticsPropKey,
  AnalyticsProps,
  AnalyticsPropValue,
} from "./analyticsPrivacy"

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

function emit(eventName: string, options: PlausibleEventOptions): void {
  try {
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
type CaptureWindow = Window & { [CAPTURE_KEY]?: { uninstall: () => void } }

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

/**
 * Start pageview capture and load the tracker. Only runs in
 * production/staging. Events queue until the tracker loads; a blocked or
 * failed load drops them and never affects the app.
 */
const initPlausible = () => {
  const domain = ANALYTICS_DOMAIN
  if (!domain) return
  installPageviewCapture()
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
        transformRequest: sanitizeAnalyticsPayload,
      })
      emitToTracker = trackerTrack
      for (const [eventName, options] of pending.splice(0)) {
        emit(eventName, options)
      }
    })
    .catch(() => {
      // A blocked or failed load is final: drop what is queued and anything
      // later, rather than queueing events that can never be sent.
      emitToTracker = () => {}
      pending.length = 0
    })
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
