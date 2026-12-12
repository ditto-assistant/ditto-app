/**
 * Cookieless, first-party app analytics. Every event passes through
 * sanitizeFirstPartyEvent before batching. GPC, DNT and explicit opt-outs
 * suppress both collection and delivery. Only the opt-out writes storage.
 */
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
  if (optOut) firstParty?.clear()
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

/** Skip local builds and automation. Respect historical self-exclusions. */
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

function emit(
  eventName: string,
  options: { url: string; props?: Record<string, string> }
) {
  try {
    if (!firstParty || isAnalyticsSuppressed() || isTrackerIgnored()) return
    let referrer: string | undefined
    if (eventName === "pageview" && !referrerSent) {
      referrerSent = true
      referrer = document.referrer
    }
    const event = sanitizeFirstPartyEvent(
      eventName,
      options.url,
      options.props,
      referrer
    )
    if (event) firstParty.enqueue(event)
  } catch {
    // A failed send must never interrupt a navigation or an error fallback.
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

if (ANALYTICS_DOMAIN && typeof window !== "undefined") {
  installFirstParty()
  installPageviewCapture()
}

/**
 * Track a custom event. Props are limited to `ANALYTICS_PROP_KEYS` with safe
 * values, and the event carries the redacted page URL. No-op in development.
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
