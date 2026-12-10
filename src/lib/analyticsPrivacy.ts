/**
 * What may leave the app for Plausible (DITTO-2772): the prop-key allowlist,
 * the value check, URL and path redaction, and the payload cleaner the
 * tracker runs on every request. Pure functions with no side effects;
 * `@/lib/analytics` wires them into the tracker and re-exports them.
 * `analytics.privacy.test.ts` scans every `track()` call against these rules.
 */
import type { PlausibleRequestPayload } from "@plausible-analytics/tracker"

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
  // Closed 3-value enum ("x_in_app" | "in_app" | "browser"): spots X WebView auth failures.
  "browser_context",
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
  // Cross-tool / ad intent: a CROSS_TOOL_INTENTS value or "other".
  "intent",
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
  "step",
  "tab",
  "tool",
  "type",
  // Paid-campaign labels (campaignOfDestination, DITTO-2748): which ad, not who.
  "utm_campaign",
  "utm_content",
  "utm_medium",
  "utm_source",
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

/** Event names are product-defined labels; anything id-like is refused. */
const SAFE_EVENT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _:.-]{0,63}$/

/** Whether an event name may be sent. */
export function isSafeAnalyticsEventName(name: string): boolean {
  return SAFE_EVENT_NAME.test(name) && !looksLikeIdentifier(name)
}

/**
 * A paid-campaign tag, as campaignOfDestination and landing-astro accept it
 * (UTM_TOKEN in onboardingIntent.ts): up to 120 characters, letters, digits
 * and `_ . -` and space. Only `utm_*` values use this longer allowance.
 */
const CAMPAIGN_TAG = /^[A-Za-z0-9][A-Za-z0-9_. -]{0,119}$/

/**
 * Keys whose values are paid-campaign tags (campaignOfDestination, UTM_TOKEN
 * up to 120). `intent` is not one: callers send a CROSS_TOOL_INTENTS value or
 * "other", so it keeps the ordinary label rule.
 */
const CAMPAIGN_KEYS: ReadonlySet<string> = new Set([
  "utm_campaign",
  "utm_content",
  "utm_medium",
  "utm_source",
])

/** Whether a campaign value may be sent. */
export function isSafeCampaignTag(value: string): boolean {
  return (
    isSafeAnalyticsString(value) ||
    (CAMPAIGN_TAG.test(value) && !looksLikeIdentifier(value))
  )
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
 * A number as it is sent: an integer below 100 million, or a fraction rounded
 * to four places. Larger integers are dropped, because a 9+ digit number is
 * far more likely to be an id, a timestamp or an exact byte count than a count.
 */
const CANONICAL_NUMBER = /^-?\d{1,8}(\.\d{1,4})?$/

function canonicalAnalyticsNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null
  const text = Number.isInteger(value)
    ? String(value)
    : String(Math.round(value * 1e4) / 1e4)
  return CANONICAL_NUMBER.test(text) ? text : null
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
      const number = canonicalAnalyticsNumber(value)
      if (number === null) continue
      clean[key] = number
    } else if (typeof value === "string") {
      // The transformRequest pass sees numbers already stringified, so a
      // canonical number string passes here as it did as a number.
      const safe = CAMPAIGN_KEYS.has(key)
        ? isSafeCampaignTag(value)
        : isSafeAnalyticsString(value) || CANONICAL_NUMBER.test(value)
      if (!safe) continue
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
  "account-export",
  "login",
  "signup",
  "auth",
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
  "talk",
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
  "messages",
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
  "account-export": { placeholder: ":id" },
  r: { placeholder: ":code" },
  apps: { placeholder: ":app", keep: new Set(["invite", "tryout", "consent"]) },
  "apps/invite": { placeholder: ":token" },
  "apps/tryout": { placeholder: ":token" },
  "apps/consent": { placeholder: ":id" },
  "companies/join": { placeholder: ":token" },
  // The owner's handle and their agent's address.
  talk: { placeholder: ":handle" },
  "talk/:handle": { placeholder: ":address" },
  "kg/claim": { placeholder: ":token" },
  // The connector is in the `connectors` event's `provider` prop instead.
  "connect/oauth": { placeholder: ":provider" },
  chat: { placeholder: ":id", keep: new Set(["archive"]) },
  messages: { placeholder: ":provider" },
  "messages/:provider": { placeholder: ":id" },
  "settings/apps": { placeholder: ":app" },
}

/**
 * Every word a route below its head may contain: the static routes of the
 * app's route tables (FullApp, OnboardingApp),
 * Settings tabs and their legacy aliases, Memories tabs, Files categories and
 * the shell's sub-routes. Any other segment is sent as `:id`, so a crafted
 * `/files/<some words>` link cannot carry text out. `analytics.privacy.test.ts`
 * derives the same list from those sources and fails when one is missing.
 */
export const ANALYTICS_PATH_WORDS: ReadonlySet<string> = new Set([
  "about",
  "about-you",
  "account",
  "account-export",
  "action",
  "agent",
  "agents",
  "all",
  "api-keys",
  "apps",
  "approvals",
  "archive",
  "archived",
  "audio",
  "auth",
  "automations",
  "billing",
  "bittensor",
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
  "desktop",
  "desktop-google",
  "desktop-sign-in",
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
  "hardware-keys",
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
  "local-computer",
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
  "on-this-computer",
  "onboarding",
  "openclaw",
  "passkeys",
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
  "security-key",
  "security-keys",
  "signup",
  "skills",
  "slack",
  "slack-link",
  "storage",
  "subjects",
  "talk",
  "tasks",
  "teleport",
  "this-computer",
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
 * anything that is not an http(s) URL. Native builds (`capacitor://localhost`)
 * never reach this: they build with `--mode capacitor`, for which
 * `@/lib/analytics` loads no tracker, and Plausible ignores `localhost` too.
 */
export function redactAnalyticsUrl(raw: string): string {
  try {
    const url = new URL(raw)
    if (!/^https?:$/.test(url.protocol)) return ""
    const clean = new URL(url.origin)
    clean.pathname = redactAnalyticsPath(url.pathname)
    for (const key of CAMPAIGN_PARAMS) {
      const value = url.searchParams.get(key)
      if (value && isSafeCampaignTag(value)) {
        clean.searchParams.set(key, value)
      }
    }
    return clean.toString()
  } catch {
    return ""
  }
}

/** A referrer reduced to its origin: which site, never which page. */
export function cleanReferrer(raw: string | null | undefined): string | null {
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
  if (!u || !isSafeAnalyticsEventName(payload.n)) return null
  const { p, ...rest } = payload
  const props = sanitizeAnalyticsProps(p)
  return {
    ...rest,
    u,
    r: cleanReferrer(payload.r),
    ...(props ? { p: props } : {}),
  }
}

/** The first-party endpoint keeps at most 20 props per event. */
const MAX_FIRST_PARTY_PROPS = 20

/** One event as `POST /api/v5/analytics/events` receives it (DITTO-3472). */
export interface FirstPartyAnalyticsEvent {
  name: string
  url: string
  referrer?: string
  props?: Record<string, string>
}

/**
 * The first-party twin of `sanitizeAnalyticsPayload`: the same event-name,
 * URL, referrer and prop rules, applied again at the transport so nothing
 * reaches our endpoint that Plausible would not have received. Returns null
 * when the event cannot be made safe.
 */
export function sanitizeFirstPartyEvent(
  name: string,
  rawUrl: string,
  props?: Readonly<Record<string, unknown>> | null,
  referrer?: string | null
): FirstPartyAnalyticsEvent | null {
  if (!isSafeAnalyticsEventName(name)) return null
  const url = redactAnalyticsUrl(rawUrl)
  if (!url) return null
  const event: FirstPartyAnalyticsEvent = { name, url }
  const origin = cleanReferrer(referrer)
  if (origin) event.referrer = origin
  const clean = sanitizeAnalyticsProps(props)
  if (clean) {
    event.props = Object.fromEntries(
      Object.entries(clean).slice(0, MAX_FIRST_PARTY_PROPS)
    )
  }
  return event
}
