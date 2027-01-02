export interface NativeNotificationNavigationTarget {
  url: string
  path: string
}

/**
 * Resolve an href supplied by a push payload without allowing the WebView to
 * leave Ditto. Capacitor's iOS scheme has an opaque URL origin, so compare its
 * protocol and host when the standard URL origin is `null`.
 */
export function resolveNativeNotificationHref(
  href: string,
  location: Pick<Location, "href" | "origin" | "protocol" | "host">
): NativeNotificationNavigationTarget | null {
  try {
    const base =
      location.origin === "null"
        ? `${location.protocol}//${location.host}`
        : location.origin
    const current = new URL(base)
    const target = new URL(href, current)
    const sameOrigin =
      current.origin === "null"
        ? target.protocol === current.protocol && target.host === current.host
        : // A blob: URL reports the origin of the page that made it.
          target.origin === current.origin &&
          target.protocol === current.protocol
    if (!sameOrigin) return null
    // "/.//host" resolves here, but its path alone names another host.
    if (target.pathname.startsWith("//")) return null

    return {
      url: target.toString(),
      path: `${target.pathname}${target.search}${target.hash}`,
    }
  } catch {
    return null
  }
}

/**
 * The in-app path a notification may link to, or "" when it names anything
 * else (another site, `javascript:`, `data:`). Every notification passes
 * through here before the app keeps it. Without a page (Node), only relative
 * paths resolve.
 */
export function safeNotificationHref(href: unknown): string {
  if (typeof href !== "string" || !href) return ""
  const page = (globalThis as { location?: Location }).location
  const location = page?.host
    ? page
    : {
        href: "https://app.invalid/",
        origin: "https://app.invalid",
        protocol: "https:",
        host: "app.invalid",
      }
  return resolveNativeNotificationHref(href, location)?.path ?? ""
}
