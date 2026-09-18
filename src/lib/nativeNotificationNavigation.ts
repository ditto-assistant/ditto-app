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
        : target.origin === current.origin
    if (!sameOrigin) return null

    return {
      url: target.toString(),
      path: `${target.pathname}${target.search}${target.hash}`,
    }
  } catch {
    return null
  }
}
