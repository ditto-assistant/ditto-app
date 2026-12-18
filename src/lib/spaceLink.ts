import { isNativePlatform } from "@/lib/platform"

/** Where links copied inside a native shell (capacitor://, file://, ditto-desktop://) point. */
export const PUBLIC_APP_ORIGIN = "https://app.heyditto.ai"
export const STAGING_APP_ORIGIN = "https://staging-app.heyditto.ai"
export const DEV_APP_ORIGIN = "https://ditto-app-dev.web.app"

function desktopHostedAppOrigin(): string {
  const channel =
    typeof window !== "undefined"
      ? window.dittoDesktop?.releaseChannel?.trim().toLowerCase()
      : undefined
  switch (channel) {
    case "staging":
      return STAGING_APP_ORIGIN
    case "dev":
      return DEV_APP_ORIGIN
    default:
      return PUBLIC_APP_ORIGIN
  }
}

/**
 * The origin a copied in-app link or external browser return URL should use:
 * the page's own web origin (so staging and previews point to themselves), or
 * the channel-matched hosted app origin when the page runs in a native or
 * bundled desktop shell whose local origin an external browser cannot open.
 */
export function shareableAppOrigin(): string {
  return typeof window !== "undefined" &&
    !isNativePlatform() &&
    /^https?:\/\//i.test(window.location.origin)
    ? window.location.origin
    : desktopHostedAppOrigin()
}

/**
 * A link that opens a Space for its members (FB-114). It is the same
 * `?graph=<alias>` address the app already navigates by, so it grants
 * nothing: the backend resolves the alias only for callers who can read the
 * Space, and everyone else lands on "This workspace is unavailable" without
 * the Space's name or contents. Personal Space has no shareable address (it
 * is each viewer's own), so it has no link.
 */
export function buildSpaceLink(alias: string): string | null {
  const trimmed = alias.trim()
  if (!trimmed || trimmed === "main") return null
  const url = new URL("/", shareableAppOrigin())
  url.searchParams.set("graph", trimmed)
  return url.toString()
}

/**
 * The post-sign-in destination for a signed-out visit that named a Space.
 * The main app entry discards ordinary paths after sign-out, but a
 * `?graph=` on a signed-out visit came from a Space link (signing out clears
 * the param), so keep the Space and nothing else: `/?graph=<alias>`.
 */
export function signedOutSpaceDestination(search: string): string | null {
  let alias: string | null = null
  try {
    alias = new URLSearchParams(search).get("graph")
  } catch {
    return null
  }
  if (!alias || !alias.trim() || alias.trim() === "main") return null
  return `/?${new URLSearchParams({ graph: alias.trim() }).toString()}`
}

// Subscription links are public previews. Never forward arbitrary query data
// into the login redirect, or interpret a malformed child as the main Space.
export function subscriptionHandle(value: string): string | null {
  const handle = value.trim().replace(/^@/, "")
  return /^[\w.-]+(?:\/[\w.-]+)?$/.test(handle) &&
    !handle.split("/").some((part) => part === "." || part === "..")
    ? handle
    : null
}

function campaignSuffix(search: string) {
  const tags = new URLSearchParams()
  for (const [key, value] of new URLSearchParams(search)) {
    if (/^(utm_[a-z0-9_]+|twclid|gclid|fbclid|msclkid)$/i.test(key)) {
      tags.append(key, value)
    }
  }
  return tags.size ? "&" + tags.toString() : ""
}

export function subscriptionDestination(handle: string, search = ""): string {
  return "/?subscribe=@" + handle + campaignSuffix(search)
}

export function subscribedSpaceDestination(alias: string, search: string) {
  return "/?" + new URLSearchParams({ graph: alias }) + campaignSuffix(search)
}
