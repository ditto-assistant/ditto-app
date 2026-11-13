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
 * third-party script runs in the app origin. `analytics.privacy.test.ts` scans
 * every `track()` call and fails on a forbidden key or value.
 */
import type {
  PlausibleEventOptions,
  PlausibleRequestPayload,
} from "@plausible-analytics/tracker"

/**
 * Every prop key the app may send. Adding one is a privacy decision: it must
 * describe product behaviour (an action, a coarse category, a count, a
 * platform), never a person or an object they own.
 */
export const ANALYTICS_PROP_KEYS = [
  "action",
  "agent",
  "app",
  "attempt",
  "auto_open",
  "captureMode",
  "closeCode",
  "component",
  "context",
  "count",
  "country",
  "delayMs",
  "duration",
  "enabled",
  "entry",
  "error_code",
  "error_type",
  "locale",
  "locked",
  "memories",
  "method",
  "mode",
  "new_account",
  "outdated",
  "platform",
  "provider",
  "readonly",
  "reason",
  "repair_offered",
  "resumeReady",
  "resumed",
  "scheduled",
  "sessionEstablished",
  "set",
  "size_bucket",
  "source",
  "tab",
  "type",
  "vendor",
  "verdict",
  "via",
  "wakeLock",
] as const

export type AnalyticsPropKey = (typeof ANALYTICS_PROP_KEYS)[number]
export type AnalyticsPropValue = string | number | boolean
export type AnalyticsProps = Partial<
  Record<AnalyticsPropKey, AnalyticsPropValue>
>

const PROP_KEYS: ReadonlySet<string> = new Set(ANALYTICS_PROP_KEYS)

/** Plausible keeps at most 30 props per event. */
const MAX_PROPS = 30

/**
 * Short ASCII product labels: no `@`, no query or path syntax, no quotes and
 * no non-ASCII text (user-written names and messages usually have some).
 */
const SAFE_STRING = /^[A-Za-z0-9][A-Za-z0-9 ._:+/()-]{0,63}$/

/**
 * Whether a string value looks like an identifier rather than a label: a
 * UUID, a long digit run (Discord snowflakes, phone numbers, timestamps), a
 * long mixed letter-digit token (Firebase uids, ULIDs, nanoids, hashes), or an
 * upper-case code with digits (Slack team ids, base-36 error ids).
 */
function looksLikeIdentifier(value: string): boolean {
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(value)) return true
  if (/\d{9,}/.test(value)) return true
  for (const token of value.split(/[^A-Za-z0-9]+/)) {
    if (token.length >= 24) return true
    const hasDigit = /\d/.test(token)
    if (!hasDigit) continue
    if (token.length >= 12 && /[A-Za-z]/.test(token)) return true
    if (token.length >= 8 && /^[A-Z0-9]+$/.test(token) && /[A-Z]/.test(token))
      return true
  }
  return false
}

/** Whether a string may be sent as a prop value or a campaign tag. */
export function isSafeAnalyticsString(value: string): boolean {
  return (
    SAFE_STRING.test(value) &&
    !value.includes("://") &&
    !looksLikeIdentifier(value)
  )
}

/**
 * The props Plausible receives: allowlisted keys with safe scalar values,
 * stringified the way Plausible stores them. Anything else is dropped.
 */
export function sanitizeAnalyticsProps(
  props: Readonly<Record<string, unknown>> | null | undefined
): Record<string, string> | undefined {
  if (!props) return undefined
  const clean: Record<string, string> = {}
  let kept = 0
  for (const [key, value] of Object.entries(props)) {
    if (kept >= MAX_PROPS) break
    if (!PROP_KEYS.has(key)) continue
    if (typeof value === "boolean") {
      clean[key] = String(value)
    } else if (typeof value === "number") {
      // Same check as strings, so the transformRequest pass (which sees the
      // stringified value) keeps exactly what this pass kept.
      if (!Number.isFinite(value) || !isSafeAnalyticsString(String(value)))
        continue
      clean[key] = String(value)
    } else if (typeof value === "string") {
      if (!isSafeAnalyticsString(value)) continue
      clean[key] = value
    } else {
      continue
    }
    kept++
  }
  return kept > 0 ? clean : undefined
}

/**
 * First path segments the app routes (FullApp) or the shell owns
 * (viewRoutes). A path under any other head is a not-found link and is sent
 * as `/:unknown`, so a mistyped or crafted URL cannot carry text out.
 * `analytics.privacy.test.ts` keeps this in step with both route tables.
 */
export const ANALYTICS_PATH_HEADS: ReadonlySet<string> = new Set([
  // FullApp routes
  "login",
  "signup",
  "onboarding",
  "rewards",
  "r",
  "device",
  "cli-auth",
  "google",
  "github",
  "slack",
  "discord",
  "connect",
  "oauth",
  "mcp",
  "agent",
  "apps",
  "companies",
  "graphs",
  "todos",
  "kg",
  // Shell surfaces (viewRoutes VIEW_PATH_HEADS)
  "chat",
  "chats",
  "files",
  "friends",
  "studio",
  "browser",
  "search",
  "temporary",
  "ai",
  "connections",
  "customize",
  "settings",
  "memories",
  "code",
  "tasks",
  "agents",
  "automations",
])

/**
 * Path slots that always hold a capability token, a share code or an object
 * id, keyed by the redacted path before them. Values listed in `keep` are
 * static routes that share the slot.
 */
const PATH_PARAM_SLOTS: Readonly<
  Record<string, { placeholder: string; keep?: ReadonlySet<string> }>
> = {
  r: { placeholder: ":code" },
  "apps/invite": { placeholder: ":token" },
  "apps/tryout": { placeholder: ":token" },
  "apps/consent": { placeholder: ":id" },
  "companies/join": { placeholder: ":token" },
  "kg/claim": { placeholder: ":token" },
  // The connector is in the `connectors` event's `provider` prop instead.
  "connect/oauth": { placeholder: ":provider" },
  chat: { placeholder: ":id", keep: new Set(["archive"]) },
}

/**
 * Every word a route below its head may contain: FullApp's static routes,
 * Settings tabs and their legacy aliases, Memories tabs, Files categories and
 * the shell's sub-routes. Any other segment is sent as `:id`, so a crafted
 * `/files/<some words>` link cannot carry text out. `analytics.privacy.test.ts`
 * derives the same list from those sources and fails when one is missing.
 */
export const ANALYTICS_PATH_WORDS: ReadonlySet<string> = new Set([
  "about",
  "about-you",
  "account",
  "agent",
  "agents",
  "all",
  "api-keys",
  "apps",
  "archive",
  "archived",
  "audio",
  "automations",
  "billing",
  "callback",
  "claim",
  "claude",
  "cli-auth",
  "code-mode",
  "code-mode-docs",
  "companies",
  "connect",
  "connections",
  "consent",
  "consoles",
  "danger",
  "dev",
  "developer",
  "device",
  "discord",
  "discord-link",
  "ditto-code",
  "ditto-mcp",
  "dittos",
  "docs",
  "encryption",
  "endpoints",
  "facts",
  "favorites",
  "feedback",
  "folders",
  "friends",
  "general",
  "github",
  "google",
  "graph",
  "graphs",
  "groups",
  "hermes",
  "hippius",
  "images",
  "import",
  "insights",
  "instructions",
  "invite",
  "join",
  "keyboard",
  "kg",
  "login",
  "map",
  "mcp",
  "mcp-keys",
  "mcp-servers",
  "mcp-setup",
  "memories",
  "memory",
  "models",
  "newkey",
  "notifications",
  "oauth",
  "onboarding",
  "openclaw",
  "passport",
  "personality",
  "preferences",
  "privacy",
  "privacy-security",
  "private-storage",
  "projects",
  "r",
  "receipts",
  "recents",
  "recipes",
  "referrals",
  "rewards",
  "router",
  "secrets",
  "security",
  "signup",
  "skills",
  "slack",
  "slack-link",
  "storage",
  "subjects",
  "tasks",
  "teleport",
  "todos",
  "transfers",
  "tryout",
  "usage",
  "use-ditto",
  "voice",
  "workflows",
])

/** No app route is deeper than this; anything below it is dropped. */
const MAX_PATH_SEGMENTS = 4

/**
 * The route shape of a path: `/companies/join/<token>` becomes
 * `/companies/join/:token`, `/chat/<thread id>` becomes `/chat/:id`, and any
 * segment that is not a known route word becomes `:id`. Idempotent, so a
 * redacted path survives a second pass unchanged.
 */
export function redactAnalyticsPath(pathname: string): string {
  const segments = pathname.split("/").filter((segment) => segment !== "")
  if (segments.length === 0) return "/"
  const head = segments[0]!
  if (!ANALYTICS_PATH_HEADS.has(head)) return "/:unknown"
  const out = [head]
  const depth = Math.min(segments.length, MAX_PATH_SEGMENTS)
  for (let i = 1; i < depth; i++) {
    const segment = segments[i]!
    const slot = PATH_PARAM_SLOTS[out.join("/")]
    if (slot && !slot.keep?.has(segment)) out.push(slot.placeholder)
    else if (ANALYTICS_PATH_WORDS.has(segment)) out.push(segment)
    else out.push(":id")
  }
  return `/${out.join("/")}`
}

/** Campaign tags Plausible reads from the URL for its Sources report. */
const CAMPAIGN_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const

/**
 * The URL Plausible receives: origin, redacted path, and safe `utm_*` tags
 * only. No other query parameter (`ref` referral codes, OAuth `code`/`state`,
 * Stripe `session_id`, `graph` ids), no hash, no credentials. Returns "" for
 * anything that is not an http(s) URL.
 */
export function redactAnalyticsUrl(raw: string): string {
  try {
    const url = new URL(raw)
    if (!/^https?:$/.test(url.protocol)) return ""
    const clean = new URL(url.origin)
    clean.pathname = redactAnalyticsPath(url.pathname)
    for (const key of CAMPAIGN_PARAMS) {
      const value = url.searchParams.get(key)
      if (value && isSafeAnalyticsString(value)) {
        clean.searchParams.set(key, value)
      }
    }
    return clean.toString()
  } catch {
    return ""
  }
}

/** A referrer reduced to its origin: which site, never which page. */
function cleanReferrer(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    return /^https?:$/.test(url.protocol) ? url.origin : null
  } catch {
    return null
  }
}

/**
 * The tracker's `transformRequest`: the last check before anything leaves the
 * browser. Drops the event when its URL cannot be made safe.
 */
export function sanitizeAnalyticsPayload(
  payload: PlausibleRequestPayload
): PlausibleRequestPayload | null {
  const u = redactAnalyticsUrl(payload.u)
  if (!u) return null
  const { p, ...rest } = payload
  const props = sanitizeAnalyticsProps(p)
  return {
    ...rest,
    u,
    r: cleanReferrer(payload.r),
    ...(props ? { p: props } : {}),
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

/** Event names are product-defined; refuse anything that is not a label. */
const SAFE_EVENT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _:.-]{0,63}$/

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
  const capturedPushState = function (
    this: History,
    ...args: Parameters<History["pushState"]>
  ) {
    pushState.apply(this, args)
    recordPageview()
  }
  const onPageshow = (event: PageTransitionEvent) => {
    if (!event.persisted) return
    lastPageviewPath = null
    recordPageview()
  }
  history.pushState = capturedPushState
  window.addEventListener("popstate", recordPageview)
  window.addEventListener("pageshow", onPageshow)
  captureWindow[CAPTURE_KEY] = {
    uninstall: () => {
      if (history.pushState === capturedPushState) history.pushState = pushState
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
    if (!SAFE_EVENT_NAME.test(eventName)) return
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
