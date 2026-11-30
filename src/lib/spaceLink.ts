import { isNativePlatform } from "@/lib/platform"

/** Where links copied inside a native shell (capacitor://, file://) point. */
export const PUBLIC_APP_ORIGIN = "https://app.heyditto.ai"

/**
 * The origin a copied in-app link should use: the page's own web origin
 * (so staging and previews copy links to themselves), or the public app
 * when the page is a native WebView whose origin no one else can open.
 */
export function shareableAppOrigin(): string {
  return typeof window !== "undefined" &&
    !isNativePlatform() &&
    /^https?:\/\//i.test(window.location.origin)
    ? window.location.origin
    : PUBLIC_APP_ORIGIN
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
